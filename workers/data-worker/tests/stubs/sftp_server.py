"""Password-protected SFTP server used as a local test double.

It runs as a separate process so a misbehaving Paramiko transport can never
block the pytest session. The parent reads the chosen port from stdout
(``PORT <n>``) and terminates the process afterwards.
"""

from __future__ import annotations

import argparse
import errno
import os
import posixpath
import socket
import threading

import paramiko


class _RootedServer(paramiko.SFTPServerInterface):
    root = ""

    def canonicalize(self, path: str) -> str:
        text = str(path or ".")
        if not text.startswith("/"):
            text = posixpath.join("/", text)
        return posixpath.normpath(text)

    def _resolve(self, path: str) -> str:
        canonical = self.canonicalize(path)
        full = os.path.realpath(os.path.join(self.root, canonical.lstrip("/")))
        if full != self.root and not full.startswith(self.root + os.sep):
            raise OSError(errno.EACCES, "path escapes the stub root")
        return full

    def _attributes(self, path: str, follow: bool = True):
        try:
            info = os.stat(self._resolve(path)) if follow else os.lstat(self._resolve(path))
        except OSError as error:
            return paramiko.SFTPServer.convert_errno(error.errno)
        return paramiko.SFTPAttributes.from_stat(info)

    def list_folder(self, path: str):
        try:
            target = self._resolve(path)
            names = sorted(os.listdir(target))
        except OSError as error:
            return paramiko.SFTPServer.convert_errno(error.errno)
        entries = []
        for name in names:
            attributes = paramiko.SFTPAttributes.from_stat(os.lstat(os.path.join(target, name)))
            attributes.filename = name
            entries.append(attributes)
        return entries

    def stat(self, path: str):
        return self._attributes(path)

    def lstat(self, path: str):
        return self._attributes(path, follow=False)

    def open(self, path: str, flags: int, attr):  # noqa: ANN001
        try:
            target = self._resolve(path)
            if flags & os.O_APPEND:
                stream = open(target, "ab+")  # noqa: SIM115
            elif flags & (os.O_WRONLY | os.O_RDWR):
                truncate = bool(flags & os.O_TRUNC) or not os.path.exists(target)
                stream = open(target, "w+b" if truncate else "r+b")  # noqa: SIM115
            else:
                stream = open(target, "rb")  # noqa: SIM115
        except OSError as error:
            return paramiko.SFTPServer.convert_errno(error.errno)
        handle = _Handle(flags)
        handle.readfile = stream
        handle.writefile = stream
        return handle

    def remove(self, path: str):
        try:
            target = self._resolve(path)
            if os.path.isdir(target):
                return paramiko.SFTP_PERMISSION_DENIED
            os.remove(target)
        except OSError as error:
            return paramiko.SFTPServer.convert_errno(error.errno)
        return paramiko.SFTP_OK

    def rename(self, oldpath: str, newpath: str):
        try:
            os.replace(self._resolve(oldpath), self._resolve(newpath))
        except OSError as error:
            return paramiko.SFTPServer.convert_errno(error.errno)
        return paramiko.SFTP_OK

    def mkdir(self, path: str, attr):  # noqa: ANN001
        try:
            os.mkdir(self._resolve(path))
        except OSError as error:
            return paramiko.SFTPServer.convert_errno(error.errno)
        return paramiko.SFTP_OK

    def rmdir(self, path: str):
        try:
            os.rmdir(self._resolve(path))
        except OSError as error:
            return paramiko.SFTPServer.convert_errno(error.errno)
        return paramiko.SFTP_OK

    def symlink(self, target_path: str, path: str):
        return paramiko.SFTP_OP_UNSUPPORTED

    def readlink(self, path: str):
        return paramiko.SFTP_OP_UNSUPPORTED


class _Handle(paramiko.SFTPHandle):
    def stat(self):
        readfile = getattr(self, "readfile", None)
        if readfile is None:
            return paramiko.SFTP_OP_UNSUPPORTED
        try:
            return paramiko.SFTPAttributes.from_stat(os.fstat(readfile.fileno()))
        except OSError as error:
            return paramiko.SFTPServer.convert_errno(error.errno)


class _AuthServer(paramiko.ServerInterface):
    def __init__(self, username: str, password: str) -> None:
        self.username = username
        self.password = password

    def check_auth_password(self, username: str, password: str) -> int:
        if username == self.username and password == self.password:
            return paramiko.AUTH_SUCCESSFUL
        return paramiko.AUTH_FAILED

    def get_allowed_auths(self, username: str) -> str:
        return "password"

    def check_channel_request(self, kind: str, chanid: int) -> int:
        if kind == "session":
            return paramiko.OPEN_SUCCEEDED
        return paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED


def _serve_client(conn: socket.socket, host_key, username: str, password: str) -> None:
    transport = paramiko.Transport(conn)
    transport.add_server_key(host_key)
    transport.set_subsystem_handler("sftp", paramiko.SFTPServer, _RootedServer)
    try:
        transport.start_server(server=_AuthServer(username, password))
        # Transport.accept() would pop the session channel without handing it
        # to the subsystem handler, which closes it and breaks the SFTP
        # handshake. Waiting on the transport thread keeps the session alive.
        transport.join()
    except Exception:
        pass
    finally:
        transport.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--username", default="user")
    parser.add_argument("--password", default="pass")
    args = parser.parse_args()

    _RootedServer.root = os.path.realpath(args.root)
    host_key = paramiko.RSAKey.generate(2048)
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind((args.host, args.port))
    listener.listen(8)
    print(f"PORT {listener.getsockname()[1]}", flush=True)

    while True:
        try:
            conn, _address = listener.accept()
        except OSError:
            return 0
        threading.Thread(
            target=_serve_client,
            args=(conn, host_key, args.username, args.password),
            daemon=True,
        ).start()


if __name__ == "__main__":
    raise SystemExit(main())
