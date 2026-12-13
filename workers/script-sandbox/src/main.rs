use std::{
    alloc::{alloc, dealloc, Layout},
    env, fs, mem,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, ExitCode},
    ptr,
};

use serde::Deserialize;
use windows_sys::Win32::{
    Foundation::{
        CloseHandle, GetLastError, LocalFree, FALSE, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT,
    },
    Security::{
        Authorization::ConvertSidToStringSidW,
        CreateRestrictedToken,
        Isolation::{CreateAppContainerProfile, DeriveAppContainerSidFromAppContainerName},
        DISABLE_MAX_PRIVILEGE, LUA_TOKEN, PSID, SECURITY_CAPABILITIES, TOKEN_ADJUST_DEFAULT,
        TOKEN_ADJUST_SESSIONID, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE, TOKEN_QUERY,
    },
    System::{
        Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE},
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            JOB_OBJECT_LIMIT_PROCESS_MEMORY,
        },
        Threading::{
            CreateProcessAsUserW, DeleteProcThreadAttributeList, GetCurrentProcess,
            GetExitCodeProcess, InitializeProcThreadAttributeList, OpenProcessToken, ResumeThread,
            UpdateProcThreadAttribute, WaitForSingleObject, CREATE_SUSPENDED,
            CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT, LPPROC_THREAD_ATTRIBUTE_LIST,
            PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, STARTF_USESTDHANDLES,
            STARTUPINFOEXW, STARTUPINFOW,
        },
    },
};

const APP_CONTAINER_NAME: &str = "DingBanTongShi.ScriptSandbox.v1";
const ERROR_ALREADY_EXISTS_HRESULT: u32 = 0x8007_00B7;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    command: String,
    args: Vec<String>,
    cwd: String,
    timeout_ms: u64,
    env: Vec<(String, String)>,
    #[serde(default)]
    app_container: bool,
    #[serde(default)]
    read_only_paths: Vec<String>,
    #[serde(default)]
    state_dir: Option<String>,
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

fn quote(value: &str) -> String {
    if !value.is_empty() && !value.contains([' ', '\t', '"']) {
        return value.to_string();
    }
    let mut out = String::from("\"");
    let mut backslashes = 0usize;
    for ch in value.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            out.push_str(&"\\".repeat(backslashes * 2 + 1));
            out.push('"');
            backslashes = 0;
        } else {
            out.push_str(&"\\".repeat(backslashes));
            out.push(ch);
            backslashes = 0;
        }
    }
    out.push_str(&"\\".repeat(backslashes * 2));
    out.push('"');
    out
}

fn command_line(request: &Request) -> String {
    let mut parts = vec![quote(&request.command)];
    parts.extend(request.args.iter().map(|arg| quote(arg)));
    parts.join(" ")
}

fn environment_block(env: &[(String, String)]) -> Vec<u16> {
    let mut block = String::new();
    for (key, value) in env {
        block.push_str(key);
        block.push('=');
        block.push_str(value);
        block.push('\0');
    }
    block.push('\0');
    block.encode_utf16().chain(std::iter::once(0)).collect()
}

fn fail(message: &str) -> ExitCode {
    eprintln!("{message}");
    ExitCode::from(125)
}

fn app_container_sid() -> Result<PSID, String> {
    let name = wide(APP_CONTAINER_NAME);
    let mut sid: PSID = ptr::null_mut();
    let hr = unsafe {
        CreateAppContainerProfile(
            name.as_ptr(),
            name.as_ptr(),
            name.as_ptr(),
            ptr::null(),
            0,
            &mut sid,
        )
    };
    if hr >= 0 && !sid.is_null() {
        return Ok(sid);
    }
    if (hr as u32) != ERROR_ALREADY_EXISTS_HRESULT {
        return Err(format!(
            "CreateAppContainerProfile failed: 0x{:08X}",
            hr as u32
        ));
    }
    let hr = unsafe { DeriveAppContainerSidFromAppContainerName(name.as_ptr(), &mut sid) };
    if hr < 0 || sid.is_null() {
        return Err(format!(
            "DeriveAppContainerSidFromAppContainerName failed: 0x{:08X}",
            hr as u32
        ));
    }
    Ok(sid)
}

fn sid_string(sid: PSID) -> Result<String, String> {
    let mut raw: *mut u16 = ptr::null_mut();
    if unsafe { ConvertSidToStringSidW(sid, &mut raw) } == FALSE || raw.is_null() {
        return Err(format!("ConvertSidToStringSidW failed: {}", unsafe {
            GetLastError()
        }));
    }
    let mut len = 0usize;
    unsafe {
        while *raw.add(len) != 0 {
            len += 1;
        }
    }
    let value = unsafe { String::from_utf16_lossy(std::slice::from_raw_parts(raw, len)) };
    unsafe {
        LocalFree(raw as *mut core::ffi::c_void);
    }
    Ok(value)
}

fn marker_path_with_prefix(state_dir: &str, prefix: &str, path: &str) -> PathBuf {
    let mut hash: u64 = 14_695_981_039_346_656_037;
    for byte in path.to_lowercase().as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(1_099_511_628_211);
    }
    PathBuf::from(state_dir).join(format!("{prefix}-{hash:016x}.ok"))
}

fn grant_acl_raw(
    path: &str,
    sid: &str,
    rights: &str,
    recursive: bool,
    state_dir: Option<&str>,
    marker_name: Option<&str>,
) -> Result<(), String> {
    let marker = match (state_dir, marker_name) {
        (Some(dir), Some(name)) => Some(marker_path_with_prefix(dir, name, path)),
        _ => None,
    };
    if let Some(marker) = marker.as_ref() {
        if marker.exists() {
            return Ok(());
        }
    }
    let mut command = Command::new("icacls");
    command
        .arg(path)
        .arg("/grant")
        .arg(format!("*{sid}:{rights}"))
        .arg("/C")
        .arg("/Q")
        .creation_flags(CREATE_NO_WINDOW);
    if recursive {
        command.arg("/T");
    }
    let output = command
        .output()
        .map_err(|error| format!("icacls failed to start: {error}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "icacls failed for {path}: {}",
            detail.trim().chars().take(300).collect::<String>()
        ));
    }
    if let (Some(marker), Some(dir)) = (marker, state_dir) {
        let _ = fs::create_dir_all(dir);
        let _ = fs::write(marker, sid);
    }
    Ok(())
}

fn grant_acl(
    path: &str,
    sid: &str,
    rights: &str,
    recursive: bool,
    state_dir: Option<&str>,
) -> Result<(), String> {
    if !Path::new(path).exists() {
        return Err(format!("ACL path does not exist: {path}"));
    }
    grant_acl_raw(path, sid, rights, recursive, state_dir, Some("acl"))
}

fn grant_optional_wildcard(path: &str, sid: &str) {
    let _ = grant_acl_raw(path, sid, "(RX)", false, None, None);
}

fn grant_python_runtime(root: &str, sid: &str, state_dir: Option<&str>) -> Result<(), String> {
    let marker = state_dir.map(|dir| marker_path_with_prefix(dir, "python", root));
    if let Some(marker) = marker.as_ref() {
        if marker.exists() {
            return Ok(());
        }
    }
    grant_acl(root, sid, "(RX)", false, None)?;
    for extension in ["exe", "dll", "pyd", "zip"] {
        grant_optional_wildcard(&format!("{root}\\*.{extension}"), sid);
    }
    let dlls = Path::new(root).join("DLLs");
    if dlls.exists() {
        grant_acl(&dlls.to_string_lossy(), sid, "(RX)", true, None)?;
    }
    let lib = Path::new(root).join("Lib");
    if lib.exists() {
        grant_acl(&lib.to_string_lossy(), sid, "(RX)", false, None)?;
        grant_optional_wildcard(&format!("{}\\*.py", lib.to_string_lossy()), sid);
        grant_optional_wildcard(&format!("{}\\*.pyd", lib.to_string_lossy()), sid);
        if let Ok(entries) = fs::read_dir(&lib) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if name == "site-packages" {
                    continue;
                }
                let path = entry.path();
                if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                    let _ = grant_acl(&path.to_string_lossy(), sid, "(RX)", true, None);
                }
            }
        }
    }
    let scripts = Path::new(root).join("Scripts");
    if scripts.exists() {
        grant_acl(&scripts.to_string_lossy(), sid, "(RX)", false, None)?;
        grant_optional_wildcard(&format!("{}\\*.exe", scripts.to_string_lossy()), sid);
    }
    let config = Path::new(root).join("pyvenv.cfg");
    if config.exists() {
        grant_acl(&config.to_string_lossy(), sid, "(RX)", false, None)?;
    }
    if let (Some(marker), Some(dir)) = (marker, state_dir) {
        let _ = fs::create_dir_all(dir);
        let _ = fs::write(marker, sid);
    }
    Ok(())
}

fn is_python_command(command: &str) -> bool {
    Path::new(command)
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| {
            let lower = name.to_ascii_lowercase();
            lower.starts_with("python") && lower.ends_with(".exe")
        })
        .unwrap_or(false)
}

fn python_runtime_roots(command: &str) -> Vec<String> {
    let mut roots = Vec::new();
    let Some(directory) = Path::new(command).parent() else {
        return roots;
    };
    let is_scripts = directory
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| name.eq_ignore_ascii_case("Scripts"))
        .unwrap_or(false);
    if is_scripts {
        if let Some(venv) = directory.parent() {
            let config = venv.join("pyvenv.cfg");
            if let Ok(text) = fs::read_to_string(&config) {
                for line in text.lines() {
                    if let Some((key, value)) = line.split_once('=') {
                        if key.trim().eq_ignore_ascii_case("home") {
                            let home = value.trim().trim_matches('"');
                            if !home.is_empty() && Path::new(home).exists() {
                                roots.push(home.to_string());
                            }
                        }
                    }
                }
            }
            if venv.exists() {
                roots.push(venv.to_string_lossy().to_string());
            }
        }
    } else {
        roots.push(directory.to_string_lossy().to_string());
    }
    roots.sort();
    roots.dedup();
    roots
}

fn same_path(left: &str, right: &str) -> bool {
    left.trim_end_matches(['\\', '/'])
        .eq_ignore_ascii_case(right.trim_end_matches(['\\', '/']))
}

unsafe fn wait_for_process(process: PROCESS_INFORMATION, job: HANDLE, timeout_ms: u64) -> ExitCode {
    AssignProcessToJobObject(job, process.hProcess);
    ResumeThread(process.hThread);
    let wait = WaitForSingleObject(process.hProcess, timeout_ms as u32);
    if wait == WAIT_TIMEOUT {
        TerminateJobObject(job, 124);
        CloseHandle(process.hThread);
        CloseHandle(process.hProcess);
        return ExitCode::from(124);
    }
    if wait != WAIT_OBJECT_0 {
        CloseHandle(process.hThread);
        CloseHandle(process.hProcess);
        return fail(&format!("WaitForSingleObject failed: {}", GetLastError()));
    }
    let mut code: u32 = 0;
    GetExitCodeProcess(process.hProcess, &mut code);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    ExitCode::from(code as u8)
}

fn launch_app_container(
    token: HANDLE,
    sid: PSID,
    request: &Request,
    command: &mut [u16],
    cwd: &[u16],
    env_block: &[u16],
    job: HANDLE,
) -> Result<ExitCode, String> {
    let mut capabilities = SECURITY_CAPABILITIES {
        AppContainerSid: sid,
        Capabilities: ptr::null_mut(),
        CapabilityCount: 0,
        Reserved: 0,
    };
    let mut size = 0usize;
    unsafe {
        InitializeProcThreadAttributeList(ptr::null_mut(), 1, 0, &mut size);
    }
    if size == 0 {
        return Err(format!(
            "InitializeProcThreadAttributeList size failed: {}",
            unsafe { GetLastError() }
        ));
    }
    let layout = Layout::from_size_align(size, 16)
        .map_err(|error| format!("attribute list layout failed: {error}"))?;
    let raw = unsafe { alloc(layout) };
    if raw.is_null() {
        return Err("attribute list allocation failed".to_string());
    }
    let list = raw as LPPROC_THREAD_ATTRIBUTE_LIST;
    let initialized = unsafe { InitializeProcThreadAttributeList(list, 1, 0, &mut size) } != FALSE;
    if !initialized {
        unsafe { dealloc(raw, layout) };
        return Err(format!(
            "InitializeProcThreadAttributeList failed: {}",
            unsafe { GetLastError() }
        ));
    }
    let updated = unsafe {
        UpdateProcThreadAttribute(
            list,
            0,
            PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize,
            &mut capabilities as *mut _ as *const core::ffi::c_void,
            mem::size_of::<SECURITY_CAPABILITIES>(),
            ptr::null_mut(),
            ptr::null(),
        )
    } != FALSE;
    if !updated {
        unsafe {
            DeleteProcThreadAttributeList(list);
            dealloc(raw, layout);
        }
        return Err(format!("UpdateProcThreadAttribute failed: {}", unsafe {
            GetLastError()
        }));
    }

    let mut startup: STARTUPINFOEXW = unsafe { mem::zeroed() };
    startup.StartupInfo.cb = mem::size_of::<STARTUPINFOEXW>() as u32;
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = unsafe { GetStdHandle(STD_INPUT_HANDLE) };
    startup.StartupInfo.hStdOutput = unsafe { GetStdHandle(STD_OUTPUT_HANDLE) };
    startup.StartupInfo.hStdError = unsafe { GetStdHandle(STD_ERROR_HANDLE) };
    startup.lpAttributeList = list;
    let mut process: PROCESS_INFORMATION = unsafe { mem::zeroed() };
    let created = unsafe {
        CreateProcessAsUserW(
            token,
            ptr::null(),
            command.as_mut_ptr(),
            ptr::null(),
            ptr::null(),
            1,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT,
            env_block.as_ptr() as *const core::ffi::c_void,
            cwd.as_ptr(),
            &startup.StartupInfo,
            &mut process,
        )
    };
    unsafe {
        DeleteProcThreadAttributeList(list);
        dealloc(raw, layout);
    }
    if created == FALSE {
        return Err(format!(
            "CreateProcessAsUserW (AppContainer) failed: {}",
            unsafe { GetLastError() }
        ));
    }
    Ok(unsafe { wait_for_process(process, job, request.timeout_ms) })
}

fn try_app_container(
    token: HANDLE,
    request: &Request,
    command: &mut [u16],
    cwd: &[u16],
    env_block: &[u16],
    job: HANDLE,
) -> Result<ExitCode, String> {
    let sid = app_container_sid()?;
    let sid_text = sid_string(sid)?;
    let python_roots = if is_python_command(&request.command) {
        python_runtime_roots(&request.command)
    } else {
        Vec::new()
    };
    grant_acl(&request.cwd, &sid_text, "(OI)(CI)(M)", true, None)?;
    for path in &request.read_only_paths {
        if python_roots.iter().any(|root| same_path(root, path)) {
            continue;
        }
        if let Err(error) = grant_acl(
            path,
            &sid_text,
            "(OI)(CI)(RX)",
            true,
            request.state_dir.as_deref(),
        ) {
            eprintln!("[sandbox] read-only ACL skipped: {error}");
        }
    }
    for root in &python_roots {
        grant_python_runtime(root, &sid_text, request.state_dir.as_deref())?;
    }
    launch_app_container(token, sid, request, command, cwd, env_block, job)
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    if args.len() != 2 {
        return fail("usage: dingbantongshi-script-sandbox <request.json>");
    }
    let request: Request = match fs::read_to_string(&args[1])
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
    {
        Some(value) => value,
        None => return fail("invalid sandbox request"),
    };

    unsafe {
        let mut token = 0 as HANDLE;
        if OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_DUPLICATE
                | TOKEN_ASSIGN_PRIMARY
                | TOKEN_QUERY
                | TOKEN_ADJUST_DEFAULT
                | TOKEN_ADJUST_SESSIONID,
            &mut token,
        ) == FALSE
        {
            return fail(&format!("OpenProcessToken failed: {}", GetLastError()));
        }
        let mut restricted = 0 as HANDLE;
        if CreateRestrictedToken(
            token,
            DISABLE_MAX_PRIVILEGE | LUA_TOKEN,
            0,
            ptr::null(),
            0,
            ptr::null(),
            0,
            ptr::null(),
            &mut restricted,
        ) == FALSE
        {
            CloseHandle(token);
            return fail(&format!("CreateRestrictedToken failed: {}", GetLastError()));
        }
        CloseHandle(token);

        let job = CreateJobObjectW(ptr::null(), ptr::null());
        if job == 0 as HANDLE {
            CloseHandle(restricted);
            return fail(&format!("CreateJobObjectW failed: {}", GetLastError()));
        }
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_PROCESS_MEMORY
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        limits.ProcessMemoryLimit = 512 * 1024 * 1024;
        limits.BasicLimitInformation.ActiveProcessLimit = 16;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const core::ffi::c_void,
            mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );

        let mut command = wide(&command_line(&request));
        let cwd = wide(&request.cwd);
        let env_block = environment_block(&request.env);

        if request.app_container {
            let mut app_command = command.clone();
            let result = try_app_container(
                restricted,
                &request,
                &mut app_command,
                &cwd,
                &env_block,
                job,
            );
            CloseHandle(restricted);
            CloseHandle(job);
            return match result {
                Ok(code) => code,
                Err(error) => fail(&format!("AppContainer sandbox failed: {error}")),
            };
        }

        let mut startup: STARTUPINFOW = mem::zeroed();
        startup.cb = mem::size_of::<STARTUPINFOW>() as u32;
        startup.dwFlags = STARTF_USESTDHANDLES;
        startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
        startup.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        startup.hStdError = GetStdHandle(STD_ERROR_HANDLE);
        let mut process: PROCESS_INFORMATION = mem::zeroed();
        let created = CreateProcessAsUserW(
            restricted,
            ptr::null(),
            command.as_mut_ptr(),
            ptr::null(),
            ptr::null(),
            1,
            CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT,
            env_block.as_ptr() as *const core::ffi::c_void,
            cwd.as_ptr(),
            &startup,
            &mut process,
        );
        CloseHandle(restricted);
        if created == FALSE {
            CloseHandle(job);
            return fail(&format!("CreateProcessAsUserW failed: {}", GetLastError()));
        }
        let code = wait_for_process(process, job, request.timeout_ms);
        CloseHandle(job);
        code
    }
}
