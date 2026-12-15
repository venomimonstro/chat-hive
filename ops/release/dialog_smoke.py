"""Local development only. Use a fresh disposable database and the dev mail log."""
import json
import os
from pathlib import Path
import secrets
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:3333"
MAIL = Path(os.environ["CHAT_DEV_LOG"])


def signup(browser, name, method, width):
    page = browser.new_context(viewport={"width": width, "height": 835}, locale="ru-RU").new_page()
    page.set_default_timeout(12000)
    email = name + "@example.org"
    page.goto(BASE + "/login")
    field = page.locator("input[type=email]")
    field.fill(email)
    with page.expect_response(lambda r: r.url == BASE + "/api/v1/auth/email/start") as result:
        page.locator(f"button[value={method}]").click()
    if not result.value.ok:
        raise RuntimeError("Email start failed")
    record = next(row for row in map(json.loads, MAIL.read_text().splitlines())
                  if row.get("msg") == "development magic link" and row.get("email") == email)
    token = parse_qs(urlsplit(record["url"]).query)["token"][0]
    if method == "link":
        page.goto(BASE + "/auth/callback#token=" + token)
        page.get_by_text("Подтвердить вход").click()
    else:
        page.locator("input[autocomplete=one-time-code]").fill(token)
        page.get_by_text("Войти по коду").click()
    page.locator("input[autocomplete=name]").fill(name)
    page.locator("input[autocomplete=username]").fill(name)
    page.locator("button[type=submit]").click()
    page.wait_for_url(BASE + "/")
    return page


def send(page, text):
    page.locator("textarea").fill(text)
    page.locator(".sendMessageButton").click()
    expect(page.locator(".messageBubble p", has_text=text)).to_be_visible()


def settings(page):
    page.goto(BASE + "/me")
    page.locator('a[href="/settings/profile"]').click()
    page.locator(".profileEditForm textarea").fill("Проверка профиля")
    page.locator(".profileEditForm button[type=submit]").click()
    page.wait_for_url(BASE + "/me")
    page.goto(BASE + "/settings/profile")
    expect(page.locator(".profileEditForm textarea")).to_have_value("Проверка профиля")
    page.goto(BASE + "/settings/language")
    for label in ["English", "Русский"]:
        button = page.get_by_role("button", name=label)
        button.click()
        expect(page.locator(".coreSaved")).to_be_visible()
        page.reload()
        expect(button).to_have_attribute("aria-pressed", "true")
    page.goto(BASE + "/settings/traffic")
    option = page.locator(".trafficOptions button").last
    option.click()
    page.reload()
    expect(option).to_have_attribute("aria-pressed", "true")
    page.locator(".trafficOptions button").first.click()
    page.goto(BASE + "/settings/security")
    expect(page.get_by_text("Скачать", exact=True)).to_be_visible()
    print("PASS settings")


def run(browser):
    suffix = secrets.token_hex(4)
    first = signup(browser, "a" + suffix, "code", 390)
    second = signup(browser, "b" + suffix, "link", 1280)
    first.bring_to_front()
    first.locator(".composeNew").click()
    first.locator(".newChatForm input").fill("@b" + suffix)
    first.locator(".newChatForm button").click()
    first.get_by_text("Написать", exact=True).click()
    send(first, "Добрый день")
    second.bring_to_front()
    second.goto(BASE + "/requests")
    second.get_by_text("Принять", exact=True).click()
    send(second, "Ответ")
    first.bring_to_front()
    reply = first.locator(".messageBubble p", has_text="Ответ")
    expect(reply).to_be_visible(timeout=12000)
    first.reload()
    expect(reply).to_be_visible()
    expect(first.locator(".messageBubble p")).to_have_count(2)
    first.locator("textarea").fill("Черновик для проверки")
    first.wait_for_function("Object.keys(sessionStorage).some(k => k.startsWith('hive.vault.draft'))", timeout=4000)
    first.reload()
    expect(first.locator("textarea")).to_have_value("Черновик для проверки")
    first.wait_for_function("!!navigator.serviceWorker.controller")
    first.context.set_offline(True)
    try:
        send(first, "Из очереди")
        first.wait_for_function("""async () => {
          const db = await new Promise(resolve => {
            const req = indexedDB.open('chat-client')
            req.onsuccess = () => resolve(req.result)
          })
          const req = db.transaction('outbox_scoped').objectStore('outbox_scoped').getAll()
          db.close()
          return new Promise(resolve => {
            req.onsuccess = () => resolve(req.result.some(row => !row.body && row.cipher && row.iv))
          })
        }""", timeout=5000)
        first.reload()
        expect(first.locator("article", has_text="Из очереди")).to_be_visible()
    finally:
        first.context.set_offline(False)
    second.bring_to_front()
    queued = second.locator(".messageBubble p", has_text="Из очереди")
    expect(queued).to_be_visible(timeout=20000)
    second.reload()
    expect(queued).to_have_count(1)
    print("PASS offline delivery")
    settings(second)
    first.bring_to_front()
    first.get_by_label("Информация и избранное").click()
    first.get_by_text("Закрепить чат",exact=True).click()
    expect(first.locator(".togglePin")).to_have_count(0)
    first.get_by_label("Информация и избранное").click()
    first.locator(".folderChoices button").first.click()
    expect(first.locator(".folderChoices")).to_have_count(0)
    first.goto(BASE+"/")
    first.locator(".folders").get_by_text("Работа",exact=True).click()
    expect(first.locator(".pinnedChat")).to_have_count(1)
    first.locator(".folders").get_by_text("★ Избранное").click()
    first.locator(".favoritesView textarea").fill("Личная заметка")
    first.locator(".folders").get_by_text("Все", exact=True).click()
    first.locator(".folders").get_by_text("★ Избранное").click()
    expect(first.locator(".favoritesView textarea")).to_have_value("Личная заметка")
    first.locator(".favoritesView form button").click()
    expect(first.locator(".favoritesView article")).to_have_count(1)
    first.reload()
    first.locator(".folders").get_by_text("★ Избранное").click()
    expect(first.locator(".favoritesView article")).to_contain_text("Личная заметка")
    print("PASS folder pin and note")
    first.goto(BASE + "/settings/security")
    with first.expect_download() as export:
        first.get_by_text("Скачать", exact=True).click()
    data = json.loads(export.value.path().read_text())
    if sorted(m["body"] for m in data["authored_messages"]) != ["Добрый день", "Из очереди"]:
        raise RuntimeError("Unexpected exported message set")
    if [n["body"] for n in data["personal_notes"]] != ["Личная заметка"]:
        raise RuntimeError("Unexpected notes export")
    print("PASS dialog and account export")
    other_tab = first.context.new_page()
    other_tab.goto(BASE + "/me")
    other_tab.get_by_role("button", name="Выйти", exact=True).click()
    other_tab.wait_for_url(BASE + "/login")
    first.wait_for_url(BASE + "/login")
    expect(first.locator("input[type=email]")).to_be_visible()
    if first.evaluate("Object.keys(sessionStorage).some(k => k.startsWith('hive.vault.'))"):
        raise RuntimeError("Private session data remained after logout")
    print("PASS cross-tab logout")


if __name__ == "__main__":
    with sync_playwright() as pw:
        run(pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH")))
