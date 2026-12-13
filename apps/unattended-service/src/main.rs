#![cfg(windows)]

use std::ffi::{c_void, OsStr, OsString};
use std::fs::{create_dir_all, OpenOptions};
use std::io::Write;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::time::{Duration, Instant};

use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_ACCESS_DENIED, ERROR_SERVICE_ALREADY_RUNNING,
    ERROR_SERVICE_DOES_NOT_EXIST, ERROR_SERVICE_EXISTS, HANDLE, STILL_ACTIVE,
};
use windows_sys::Win32::System::Environment::{
    CreateEnvironmentBlock, DestroyEnvironmentBlock,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::RemoteDesktop::{
    WTSGetActiveConsoleSessionId, WTSQueryUserToken,
};
use windows_sys::Win32::System::Services::{
    ChangeServiceConfig2W, ChangeServiceConfigW, CloseServiceHandle, ControlService,
    CreateServiceW, DeleteService, OpenSCManagerW, OpenServiceW, QueryServiceStatus,
    RegisterServiceCtrlHandlerExW, SERVICE_ACCEPT_SHUTDOWN, SERVICE_ACCEPT_STOP,
    SERVICE_ALL_ACCESS, SERVICE_AUTO_START, SERVICE_CONFIG_DESCRIPTION, SERVICE_CONTROL_INTERROGATE,
    SERVICE_CONTROL_SHUTDOWN, SERVICE_CONTROL_STOP, SERVICE_DESCRIPTIONW, SERVICE_ERROR_NORMAL,
    SERVICE_RUNNING, SERVICE_START_PENDING, SERVICE_STATUS,
    SERVICE_STATUS_HANDLE, SERVICE_STOP, SERVICE_STOP_PENDING, SERVICE_STOPPED,
    SERVICE_TABLE_ENTRYW, SERVICE_WIN32_OWN_PROCESS, SERVICE_QUERY_STATUS, SC_MANAGER_CONNECT,
    SC_MANAGER_CREATE_SERVICE, SetServiceStatus, StartServiceCtrlDispatcherW, StartServiceW,
};
use windows_sys::Win32::System::Threading::{
    CreateProcessAsUserW, GetExitCodeProcess, TerminateProcess,
    CREATE_NO_WINDOW, CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION, STARTUPINFOW,
};

const SERVICE_NAME: &str = "DingBanTongShiUnattended";
const SERVICE_DISPLAY_NAME: &str = "DingBanTongShi 无人值守服务";
const SERVICE_DESCRIPTION: &str = "在登录会话中运行 DingBanTongShi 队列消费代理，关闭客户端后仍可执行无人值守任务。";
const SERVICE_LOG_MAX_BYTES: u64 = 2 * 1024 * 1024;

static STOP: AtomicBool = AtomicBool::new(false);
static STATUS_HANDLE: AtomicIsize = AtomicIsize::new(0);
static CURRENT_STATE: AtomicU32 = AtomicU32::new(SERVICE_STOPPED);
static RUNTIME_ROOT: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value
        .as_ref()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn quote(value: &Path) -> String {
    format!("\"{}\"", value.display())
}

fn program_data_dir() -> PathBuf {
    std::env::var_os("ProgramData")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"))
        .join("DingBanTongShi")
        .join("unattended")
}

fn service_log(message: &str) {
    let line = format!("[{}] {}\n", now_text(), message);
    let directory = program_data_dir();
    let _ = create_dir_all(&directory);
    let path = directory.join("service.log");
    if std::fs::metadata(&path).map(|meta| meta.len() >= SERVICE_LOG_MAX_BYTES).unwrap_or(false) {
        let rotated = directory.join("service.log.1");
        let _ = std::fs::remove_file(&rotated);
        let _ = std::fs::rename(&path, &rotated);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = file.write_all(line.as_bytes());
    }
    println!("{message}");
}

fn now_text() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn runtime_root() -> PathBuf {
    if let Some(path) = RUNTIME_ROOT.get() {
        return path.clone();
    }
    let exe = std::env::current_exe().unwrap_or_default();
    // <runtime>/service/dingbantongshi-unattended-service.exe
    exe.parent()
        .and_then(Path::parent)
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn report_status(state: u32) {
    let handle = STATUS_HANDLE.load(Ordering::SeqCst) as SERVICE_STATUS_HANDLE;
    if handle.is_null() {
        return;
    }
    let status = SERVICE_STATUS {
        dwServiceType: SERVICE_WIN32_OWN_PROCESS,
        dwCurrentState: state,
        dwControlsAccepted: SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN,
        dwWin32ExitCode: 0,
        dwServiceSpecificExitCode: 0,
        dwCheckPoint: 0,
        dwWaitHint: 0,
    };
    unsafe {
        SetServiceStatus(handle, &status);
    }
    CURRENT_STATE.store(state, Ordering::SeqCst);
}

unsafe extern "system" fn control_handler(
    _control: u32,
    event_type: u32,
    _event_data: *mut c_void,
    _context: *mut c_void,
) -> u32 {
    match event_type {
        SERVICE_CONTROL_STOP | SERVICE_CONTROL_SHUTDOWN => {
            STOP.store(true, Ordering::SeqCst);
            report_status(SERVICE_STOP_PENDING);
        }
        SERVICE_CONTROL_INTERROGATE => {
            report_status(CURRENT_STATE.load(Ordering::SeqCst));
        }
        _ => {}
    }
    0
}

struct ServiceProcess {
    process: HANDLE,
    job: HANDLE,
    pid: u32,
}

impl ServiceProcess {
    fn running(&self) -> bool {
        let mut code = 0u32;
        unsafe {
            GetExitCodeProcess(self.process, &mut code) != 0 && code == STILL_ACTIVE as u32
        }
    }

    fn stop(&mut self) {
        unsafe {
            if !self.job.is_null() {
                // KILL_ON_JOB_CLOSE terminates the agent and all descendants.
                CloseHandle(self.job);
                self.job = ptr::null_mut();
            }
            if !self.process.is_null() {
                TerminateProcess(self.process, 1);
                CloseHandle(self.process);
                self.process = ptr::null_mut();
            }
        }
    }
}

impl Drop for ServiceProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

enum RunningChild {
    Service(ServiceProcess),
    Console(std::process::Child),
}

impl RunningChild {
    fn running(&mut self) -> bool {
        match self {
            RunningChild::Service(child) => child.running(),
            RunningChild::Console(child) => matches!(child.try_wait(), Ok(None)),
        }
    }

    fn stop(&mut self) {
        match self {
            RunningChild::Service(child) => child.stop(),
            RunningChild::Console(child) => {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn spawn_job(process: HANDLE) -> HANDLE {
    unsafe {
        let job = CreateJobObjectW(ptr::null(), ptr::null());
        if job.is_null() {
            return ptr::null_mut();
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        AssignProcessToJobObject(job, process);
        job
    }
}

fn spawn_in_active_session(runtime: &Path) -> Result<ServiceProcess, String> {
    let node = runtime.join("node").join("node.exe");
    let agent = runtime.join("unattended-agent").join("agent.mjs");
    if !node.exists() {
        return Err(format!("缺少 Node 运行时：{}", node.display()));
    }
    if !agent.exists() {
        return Err(format!("缺少无人值守代理：{}", agent.display()));
    }

    let session_id = unsafe { WTSGetActiveConsoleSessionId() };
    if session_id == u32::MAX {
        return Err("当前没有已登录的交互式用户会话。".to_string());
    }

    unsafe {
        let mut token: HANDLE = ptr::null_mut();
        if WTSQueryUserToken(session_id, &mut token) == 0 {
            return Err(format!(
                "无法获取会话 {session_id} 的用户令牌（错误 {}）。",
                GetLastError()
            ));
        }

        let mut environment: *mut c_void = ptr::null_mut();
        if CreateEnvironmentBlock(&mut environment, token, 0) == 0 {
            let error = GetLastError();
            CloseHandle(token);
            return Err(format!("无法创建用户环境块（错误 {error}）。"));
        }

        let command_line_text = format!(
            "{} {} {}",
            quote(&node),
            quote(&agent),
            quote(runtime)
        );
        let mut command_line = wide(command_line_text);
        let desktop = wide("winsta0\\default");
        let working_dir = wide(runtime);

        let mut startup: STARTUPINFOW = std::mem::zeroed();
        startup.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
        startup.lpDesktop = desktop.as_ptr() as *mut u16;
        let mut process_info: PROCESS_INFORMATION = std::mem::zeroed();

        let created = CreateProcessAsUserW(
            token,
            ptr::null(),
            command_line.as_mut_ptr(),
            ptr::null(),
            ptr::null(),
            0,
            CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW,
            environment,
            working_dir.as_ptr(),
            &mut startup,
            &mut process_info,
        );

        DestroyEnvironmentBlock(environment);
        CloseHandle(token);

        if created == 0 {
            return Err(format!(
                "无法在用户会话中启动无人值守代理（错误 {}）。",
                GetLastError()
            ));
        }

        CloseHandle(process_info.hThread);
        let job = spawn_job(process_info.hProcess);
        Ok(ServiceProcess {
            process: process_info.hProcess,
            job,
            pid: process_info.dwProcessId,
        })
    }
}

fn spawn_console(runtime: &Path) -> Result<std::process::Child, String> {
    let node = runtime.join("node").join("node.exe");
    let agent = runtime.join("unattended-agent").join("agent.mjs");
    let executable = if node.exists() {
        node
    } else {
        PathBuf::from("node")
    };
    std::process::Command::new(executable)
        .arg(agent)
        .arg(runtime)
        .current_dir(runtime)
        .spawn()
        .map_err(|error| format!("启动代理失败：{error}"))
}

fn run_loop(console: bool) {
    let runtime = runtime_root();
    let mut child: Option<RunningChild> = None;
    let mut last_error = Instant::now() - Duration::from_secs(120);
    service_log(&format!(
        "service loop started, runtime={}, console={console}",
        runtime.display()
    ));

    while !STOP.load(Ordering::SeqCst) {
        if let Some(current) = child.as_mut() {
            if !current.running() {
                service_log("unattended agent exited; restarting shortly");
                child = None;
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
        } else {
            let spawned = if console {
                spawn_console(&runtime).map(RunningChild::Console)
            } else {
                spawn_in_active_session(&runtime).map(RunningChild::Service)
            };
            match spawned {
                Ok(process) => {
                    let detail = match &process {
                        RunningChild::Service(process) => format!("pid={}", process.pid),
                        RunningChild::Console(process) => format!("pid={}", process.id()),
                    };
                    service_log(&format!("unattended agent started ({detail})"));
                    child = Some(process);
                }
                Err(error) => {
                    if last_error.elapsed() >= Duration::from_secs(30) {
                        service_log(&error);
                        last_error = Instant::now();
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_secs(1));
    }

    if let Some(mut process) = child.take() {
        service_log("stopping unattended agent");
        process.stop();
    }
    service_log("service loop stopped");
}

unsafe extern "system" fn service_main(_argc: u32, _argv: *mut *mut u16) {
    let name = wide(SERVICE_NAME);
    let handle = RegisterServiceCtrlHandlerExW(
        name.as_ptr(),
        Some(control_handler),
        ptr::null(),
    );
    STATUS_HANDLE.store(handle as isize, Ordering::SeqCst);
    report_status(SERVICE_START_PENDING);
    report_status(SERVICE_RUNNING);
    STOP.store(false, Ordering::SeqCst);
    run_loop(false);
    report_status(SERVICE_STOPPED);
    STATUS_HANDLE.store(0, Ordering::SeqCst);
}

fn parse_runtime_arg(args: &[OsString]) -> Option<PathBuf> {
    args.iter()
        .position(|arg| arg == "--runtime")
        .and_then(|index| args.get(index + 1))
        .map(PathBuf::from)
}

fn last_error_text() -> String {
    let code = unsafe { GetLastError() };
    format!("{code}: {}", std::io::Error::from_raw_os_error(code as i32))
}

fn install_service() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|error| format!("无法定位服务程序：{error}"))?;
    let runtime = runtime_root();
    let binary_path = format!(
        "{} --service --runtime {}",
        quote(&exe),
        quote(&runtime)
    );
    let service_name = wide(SERVICE_NAME);
    let display_name = wide(SERVICE_DISPLAY_NAME);
    let binary = wide(&binary_path);
    let description = wide(SERVICE_DESCRIPTION);

    unsafe {
        let manager = OpenSCManagerW(
            ptr::null(),
            ptr::null(),
            SC_MANAGER_CONNECT | SC_MANAGER_CREATE_SERVICE,
        );
        if manager.is_null() {
            let error = last_error_text();
            return Err(format!(
                "无法打开服务管理器（{error}）。安装服务需要管理员权限。"
            ));
        }

        let mut service = CreateServiceW(
            manager,
            service_name.as_ptr(),
            display_name.as_ptr(),
            SERVICE_ALL_ACCESS,
            SERVICE_WIN32_OWN_PROCESS,
            SERVICE_AUTO_START,
            SERVICE_ERROR_NORMAL,
            binary.as_ptr(),
            ptr::null(),
            ptr::null_mut(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
        );

        if service.is_null() {
            let error = GetLastError();
            if error == ERROR_SERVICE_EXISTS {
                service = OpenServiceW(manager, service_name.as_ptr(), SERVICE_ALL_ACCESS);
                if service.is_null() {
                    let detail = last_error_text();
                    CloseServiceHandle(manager);
                    return Err(format!("无法更新已有服务（{detail}）。"));
                }
                let changed = ChangeServiceConfigW(
                    service,
                    SERVICE_WIN32_OWN_PROCESS,
                    SERVICE_AUTO_START,
                    SERVICE_ERROR_NORMAL,
                    binary.as_ptr(),
                    ptr::null(),
                    ptr::null_mut(),
                    ptr::null(),
                    ptr::null(),
                    ptr::null(),
                    display_name.as_ptr(),
                );
                if changed == 0 {
                    let detail = last_error_text();
                    CloseServiceHandle(service);
                    CloseServiceHandle(manager);
                    return Err(format!("无法更新服务配置（{detail}）。"));
                }
            } else if error == ERROR_ACCESS_DENIED {
                CloseServiceHandle(manager);
                return Err("安装服务需要管理员权限，请在 UAC 提示中允许。".to_string());
            } else {
                let detail = last_error_text();
                CloseServiceHandle(manager);
                return Err(format!("无法创建服务（{detail}）。"));
            }
        }

        let mut description_wide = description;
        let description_struct = SERVICE_DESCRIPTIONW {
            lpDescription: description_wide.as_mut_ptr(),
        };
        let _ = ChangeServiceConfig2W(
            service,
            SERVICE_CONFIG_DESCRIPTION,
            &description_struct as *const _ as *const c_void,
        );

        let started = StartServiceW(service, 0, ptr::null());
        if started == 0 {
            let error = GetLastError();
            if error != ERROR_SERVICE_ALREADY_RUNNING {
                CloseServiceHandle(service);
                CloseServiceHandle(manager);
                return Err(format!(
                    "服务已安装，但启动失败（{}）。可稍后重试。",
                    last_error_text()
                ));
            }
        }

        CloseServiceHandle(service);
        CloseServiceHandle(manager);
    }

    println!("DingBanTongShi 无人值守服务已安装并启动。");
    Ok(())
}

fn uninstall_service() -> Result<(), String> {
    let service_name = wide(SERVICE_NAME);
    unsafe {
        let manager = OpenSCManagerW(ptr::null(), ptr::null(), SC_MANAGER_CONNECT);
        if manager.is_null() {
            return Err(format!(
                "无法打开服务管理器（{}）。卸载服务需要管理员权限。",
                last_error_text()
            ));
        }
        let service = OpenServiceW(
            manager,
            service_name.as_ptr(),
            SERVICE_STOP | SERVICE_QUERY_STATUS | 0x0001_0000,
        );
        if service.is_null() {
            let error = GetLastError();
            CloseServiceHandle(manager);
            if error == ERROR_SERVICE_DOES_NOT_EXIST {
                println!("DingBanTongShi 无人值守服务尚未安装。");
                return Ok(());
            }
            return Err(format!("无法打开服务（{error}）。"));
        }

        let mut status: SERVICE_STATUS = std::mem::zeroed();
        if ControlService(service, SERVICE_CONTROL_STOP, &mut status) == 0 {
            let error = GetLastError();
            if error != ERROR_SERVICE_DOES_NOT_EXIST {
                // The service may already be stopped.
            }
        }
        for _ in 0..40 {
            if QueryServiceStatus(service, &mut status) == 0 || status.dwCurrentState == SERVICE_STOPPED {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        if DeleteService(service) == 0 {
            let detail = last_error_text();
            CloseServiceHandle(service);
            CloseServiceHandle(manager);
            return Err(format!("无法删除服务（{detail}）。"));
        }
        CloseServiceHandle(service);
        CloseServiceHandle(manager);
    }
    println!("DingBanTongShi 无人值守服务已卸载。");
    Ok(())
}

fn print_status() {
    let service_name = wide(SERVICE_NAME);
    unsafe {
        let manager = OpenSCManagerW(ptr::null(), ptr::null(), SC_MANAGER_CONNECT);
        if manager.is_null() {
            println!("installed=false error={}", last_error_text());
            return;
        }
        let service = OpenServiceW(
            manager,
            service_name.as_ptr(),
            SERVICE_QUERY_STATUS,
        );
        if service.is_null() {
            println!("installed=false");
            CloseServiceHandle(manager);
            return;
        }
        let mut status: SERVICE_STATUS = std::mem::zeroed();
        if QueryServiceStatus(service, &mut status) != 0 {
            println!(
                "installed=true state={} running={}",
                status.dwCurrentState,
                status.dwCurrentState == SERVICE_RUNNING
            );
        } else {
            println!("installed=true state=unknown");
        }
        CloseServiceHandle(service);
        CloseServiceHandle(manager);
    }
}

fn main() {
    let args: Vec<OsString> = std::env::args_os().collect();
    if let Some(path) = parse_runtime_arg(&args) {
        let _ = RUNTIME_ROOT.set(path);
    }

    if args.iter().any(|arg| arg == "--install") {
        match install_service() {
            Ok(()) => std::process::exit(0),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
    }
    if args.iter().any(|arg| arg == "--uninstall") {
        match uninstall_service() {
            Ok(()) => std::process::exit(0),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
    }
    if args.iter().any(|arg| arg == "--status") {
        print_status();
        std::process::exit(0);
    }
    if args.iter().any(|arg| arg == "--console") {
        STOP.store(false, Ordering::SeqCst);
        run_loop(true);
        return;
    }

    let service_name = wide(SERVICE_NAME);
    let table = [
        SERVICE_TABLE_ENTRYW {
            lpServiceName: service_name.as_ptr() as *mut u16,
            lpServiceProc: Some(service_main),
        },
        SERVICE_TABLE_ENTRYW {
            lpServiceName: ptr::null_mut(),
            lpServiceProc: None,
        },
    ];
    let started = unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) };
    if started == 0 {
        eprintln!(
            "无法连接服务控制管理器（{}）。调试时可使用 --console。",
            last_error_text()
        );
        std::process::exit(1);
    }
}
