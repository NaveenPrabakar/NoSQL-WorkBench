import json, urllib.request
from playwright.sync_api import sync_playwright
errors=[]; n=[0]
def say(m): n[0]+=1; print(f"{n[0]:>2}. {m}")
mock = lambda: json.load(urllib.request.urlopen("http://127.0.0.1:8004/debug"))
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1400,"height":900})
    pg.on("console", lambda m: errors.append(m.text) if m.type=="error" else None); pg.on("pageerror", lambda e: errors.append("pageerror: "+str(e)))
    pg.on("dialog", lambda d: d.accept())
    def connect(readonly, label):
        pg.get_by_title("Connections").click(); pg.wait_for_selector("text=Remember this connection")
        cb = pg.get_by_label("Read-only", exact=False)
        (cb.check if readonly else cb.uncheck)(); pg.get_by_role("button", name="Connect", exact=True).click()
        pg.wait_for_selector("text=Remember this connection", state="detached")
    pg.goto("http://127.0.0.1:3993"); pg.wait_for_selector("text=Remember this connection")
    pg.get_by_label("Authentication").select_option("local"); pg.get_by_placeholder("http://localhost:8000").fill("http://127.0.0.1:8004")
    pg.get_by_label("Read-only", exact=False).uncheck(); pg.get_by_role("button", name="Connect", exact=True).click()
    pg.wait_for_selector("text=Remember this connection", state="detached")
    pg.locator("aside >> text=Users").dblclick(); pg.wait_for_selector("td:has-text('alice')")
    say(f"start: {mock()}")

    # --- make changes through the UI
    pg.locator("td:text-is('u1')").click(); pg.get_by_role("button", name="Delete", exact=True).click(); pg.wait_for_selector("td:text-is('u1')", state="detached")
    pg.locator("td:text-is('u2')").click(); pg.get_by_role("button", name="Edit", exact=True).click()
    ta = pg.locator("textarea"); ta.fill(ta.input_value().replace("bob","robert")); pg.get_by_role("button", name="Save", exact=True).click(); pg.wait_for_selector("td:has-text('robert')")
    pg.get_by_role("button", name="Add", exact=True).click(); pg.locator("textarea").fill('{"userId":"u3","name":"carol"}'); pg.get_by_role("button", name="Save", exact=True).click(); pg.wait_for_selector("td:has-text('carol')")
    say(f"after delete u1 / edit u2 / add u3: {mock()}")

    # --- open the log
    pg.get_by_title("Operation log").click(); pg.wait_for_selector("tbody:visible tr")
    rows = lambda: [r.inner_text().replace("\t"," | ").replace("\n"," ") for r in pg.locator("tbody:visible tr").all()]
    for r in rows(): print("      ", r[:150])
    say(f"log has {len(rows())} entries, newest first; credentials in the page? {'accessKey' in pg.content()}")

    # --- restore a deleted item
    pg.locator("tr:has-text('Deleted item userId=u1')").click()
    say(f"details show the copy taken before delete: {'alice' in pg.get_by_test_id('log-details').inner_text()}")
    pg.get_by_role("button", name="Restore previous version").click(); pg.wait_for_selector("text=The restore itself is now in the log", timeout=5000)
    pg.wait_for_selector("span:text-is('Restored')", timeout=6000); say(f"restore deleted item -> mock: {mock()}")
    # --- undo a created item
    pg.locator("tr:has-text('Added item userId=u3')").click(); pg.get_by_role("button", name="Undo (remove this item)").click(); pg.wait_for_selector("text=The restore itself is now in the log")
    say(f"undo creation of u3 -> mock: {mock()}")
    # --- revert an edit
    pg.locator("tr:has-text('Replaced item userId=u2')").click()
    say(f"edit entry shows before 'bob' and after 'robert': {'bob' in pg.get_by_test_id('log-details').inner_text() and 'robert' in pg.get_by_test_id('log-details').inner_text()}")
    pg.get_by_role("button", name="Restore previous version").click(); pg.wait_for_selector("text=The restore itself is now in the log")
    say(f"revert edit of u2 -> mock: {mock()}")

    # --- filters/search
    log_filter = pg.get_by_role("group", name="Filter")
    pick = lambda name: log_filter.get_by_role("button", name=name, exact=True).click()
    pick("Failures"); pg.wait_for_selector("text=Nothing matches that filter."); say("Failures filter: nothing failed")
    pick("Data changes"); pg.wait_for_timeout(300); say(f"Data changes filter: {len(rows())} rows, none are connections: {not any('Connect' in r for r in rows())}")
    pick("All"); pg.get_by_label("Search the log").fill("u3"); pg.wait_for_timeout(300); say(f"search 'u3': {len(rows())} rows")
    pg.get_by_label("Search the log").fill("")

    # --- read-only: restore is disabled with a reason
    connect(True, "ro"); pg.get_by_title("Operation log").click(); pg.wait_for_selector("tbody:visible tr")
    pg.locator("tr:has-text('Deleted item userId=u1')").click()
    rb = pg.get_by_role("button", name="Restore previous version") if pg.get_by_role("button", name="Restore previous version").count() else None
    say(f"read-only: restore button disabled={rb.is_disabled() if rb else 'n/a (already restored)'}")
    pg.locator("tr:has-text('Replaced item userId=u2')").click()
    # --- clear
    pg.get_by_role("button", name="Clear log…").click(); pg.wait_for_selector("tbody:visible tr:has-text('Operation log cleared')", timeout=5000)
    say(f"clear: {len(rows())} entry left -> {rows()[0][:80]}")
    pg.screenshot(path="/tmp/shot_log.png"); b.close()
print("console errors:", errors or "none")
