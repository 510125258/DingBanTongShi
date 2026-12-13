"""Minimal SSH exec server used by the data-worker integration tests."""

from __future__ import annotations

import argparse
import socket
import sys
import threading
import time

import paramiko


class _Server(paramiko.ServerInterface):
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

    def check_channel_exec_request(self, channel, command) -> bool:
        text = command.decode("utf-8", "replace")

        def respond() -> None:
            time.sleep(0.1)
            channel.sendall(f"ran: {text}\n".encode())
            channel.send_exit_status(0)
            time.sleep(0.1)
            channel.close()

        threading.Thread(target=respond, daemon=True).start()
        return True


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--username", default="user")
    parser.add_argument("--password", default="pass")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()

    key = paramiko.RSAKey.generate(2048)
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(("127.0.0.1", args.port))
    server.listen(1)
    print(f"PORT {server.getsockname()[1]}", flush=True)

    def serve() -> None:
        while True:
            client, _address = server.accept()
            transport = paramiko.Transport(client)
            transport.add_server_key(key)
            try:
                transport.start_server(server=_Server(args.username, args.password))
                channels = []
                while transport.is_active():
                    channel = transport.accept(0.5)
                    if channel is not None:
                        channels.append(channel)
            except Exception:
                pass
            finally:
                transport.close()

    threading.Thread(target=serve, daemon=True).start()
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        server.close()


if __name__ == "__main__":
    sys.exit(main())
