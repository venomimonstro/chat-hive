"""Interactive installation from a trusted checkout on a dedicated host."""
import getpass
import os
from pathlib import Path
import re
import secrets
import smtplib
import socket
import ssl
import subprocess
import sys
import time

env = Path(".env.production")
compose = ["docker", "compose", "--env-file", str(env), "-f", "docker-compose.prod.yml"]


def run(*args, check=True):
    return subprocess.run(args, check=check, stdout=sys.stderr).returncode


def ask(label, pattern):
    while True:
        value = input(label + " ").strip()
        if re.fullmatch(pattern, value):
            return value
        print("Проверьте формат", file=sys.stderr)


def configure():
    for port in (80, 443):
        with socket.socket() as sock:
            try:
                sock.bind(("0.0.0.0", port))
            except OSError:
                sys.exit(f"Порт {port} занят. Другие службы не остановлены.")
    domain = r"(?:[a-zA-Z0-9][a-zA-Z0-9-]*\.)+[a-zA-Z]{2,63}"
    email = r"[a-zA-Z0-9._+%-]+@" + domain
    host = ask("Домен без https://", domain).lower()
    socket.getaddrinfo(host, 443)
    owner = ask("Почта владельца и контакт для TLS", email).lower()
    smtp = ask("SMTP с STARTTLS на 587 или auto для Яндекс, Mail.ru, Gmail", domain + "|auto")
    if smtp == "auto":
        sender = ask("Почта отправителя", email)
        user = sender
        hosts = {"yandex.ru": "smtp.yandex.ru", "ya.ru": "smtp.yandex.ru",
                 "gmail.com": "smtp.gmail.com", "mail.ru": "smtp.mail.ru",
                 "bk.ru": "smtp.mail.ru", "inbox.ru": "smtp.mail.ru", "list.ru": "smtp.mail.ru"}
        smtp = hosts.get(sender.split("@")[1].lower()) or ask("Укажите имя SMTP-сервера", domain)
        print(f"Проверяю {smtp} с STARTTLS", file=sys.stderr)
    else:
        user = ask("Логин SMTP", r"[a-zA-Z0-9._@+%-]+")
        sender = ask("Почта отправителя", email)
    password = getpass.getpass("Пароль SMTP (ввод скрыт) ")
    if not password or "'" in password or "\\" in password or "\r" in password or "\n" in password:
        sys.exit("Используйте пароль приложения без одинарной кавычки и обратной косой черты.")
    try:
        with smtplib.SMTP(smtp, 587, timeout=15) as client:
            client.starttls(context=ssl.create_default_context())
            client.login(user, password)
    except (OSError, smtplib.SMTPException):
        sys.exit("Не удалось подтвердить SMTP. Проверьте STARTTLS, логин и пароль.")
    template = Path(".env.production.example").read_text()
    text = template.replace("chat.example.ru", host).replace("ops@example.ru", owner)
    text = text.replace("CHANGE_ME_LONG_RANDOM", secrets.token_hex(32))
    values = dict(CHAT_SMTP_ADDR=smtp + ":587", CHAT_SMTP_FROM=sender,
                  CHAT_SMTP_USERNAME=user, CHAT_SMTP_PASSWORD="'" + password + "'")
    lines = [line.split("=")[0] + "=" + values[line.split("=")[0]]
             if line.split("=")[0] in values else line for line in text.splitlines()]
    lines.append("CHAT_INTEGRATION_KEY=" + secrets.token_hex(32))
    with env.open("x") as f:
        f.write("\n".join(lines) + "\n")
    return host, owner


def install():
    os.umask(0o077)
    if sys.argv[1:] == ["--resume"]:
        params = dict(line.split("=", 1) for line in env.read_text().splitlines()
                      if "=" in line and not line.startswith("#"))
        host, owner = params["CHAT_PUBLIC_HOST"], params["CHAT_TLS_EMAIL"]
        if input(f"Для продолжения введите почту первого владельца {owner} ") != owner:
            sys.exit("Установка отменена")
    elif env.exists() or sys.argv[1:]:
        sys.exit("Для продолжения прерванной первой установки используйте --resume")
    else:
        host, owner = configure()
    run(*compose, "config", "--quiet")
    run("docker", "build", "-t", "chat-web:local", "./web")
    run(*compose, "up", "-d", "--build")
    base = "https://" + host
    for _ in range(60):
        if all(run("curl", "-fs", "--max-time", "5", "--resolve", host + ":443:127.0.0.1",
                   "-o", "/dev/null", base + path, check=False) == 0
               for path in ("/health/ready", "/api/v1/me/group-policy", "/login", "/admin", "/admin/integrations")):
            break
        time.sleep(3)
    else:
        sys.exit("HTTPS или сервисы не готовы. Проверьте DNS, порты и журнал Compose.")
    print(base, base + "/admin", sep="\n", flush=True)
    print(f"Войдите через {owner} и добавьте ключ доступа в {base}/settings/security. Ожидаю до 30 минут.", file=sys.stderr)
    for _ in range(180):
        status = run(*compose, "exec", "-T", "-e", "CHAT_ADMIN_BOOTSTRAP_CONFIRM=I_UNDERSTAND",
                     "api", "/chat-adminctl", "-first-owner", "-email", owner, "-role", "owner",
                     "-reason", "First installation", check=False)
        if status == 0:
            print("Владелец назначен. Войдите заново с ключом доступа.", file=sys.stderr)
            return
        if status != 3:
            sys.exit("Назначение владельца остановлено")
        time.sleep(10)
    sys.exit("Сайт запущен. Для завершения назначения владельца повторите с --resume")


if __name__ == "__main__":
    install()
