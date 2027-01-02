"""Browses a real Cassandra through the web app.

Needs the built web server on 127.0.0.1:3997 and the Compose `cassandra` service in the project named by
CASSANDRA_COMPOSE_PROJECT.
"""
import os, subprocess
from playwright.sync_api import sync_playwright, expect

PROJECT = os.environ.get("CASSANDRA_COMPOSE_PROJECT", "nosql-studio-cassandra-test")

def cql(statement):
    subprocess.run(["docker", "compose", "-p", PROJECT, "--profile", "cassandra", "exec", "-T", "cassandra", "cqlsh", "-e", statement], check=True)

for keyspace in ("shop_e2e", "empty_e2e"):
    cql(f"DROP KEYSPACE IF EXISTS {keyspace}")
    cql(f"CREATE KEYSPACE {keyspace} WITH replication = {{'class': 'SimpleStrategy', 'replication_factor': 1}}")
cql("CREATE TABLE shop_e2e.events (tenant text, region text, day date, at timestamp, owner text static, payload text, "
    "PRIMARY KEY ((tenant, region), day, at)) WITH CLUSTERING ORDER BY (day DESC, at ASC)")

errors = []
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1400, "height": 900})
    page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto("http://127.0.0.1:3997")
    page.wait_for_selector("text=Remember this connection")
    page.get_by_label("Database engine").select_option("cassandra")
    page.get_by_label("Port", exact=True).fill("9043")
    page.get_by_label("Keyspace (optional)").fill("shop_e2e")
    page.get_by_role("button", name="Connect", exact=True).click()
    page.wait_for_selector("text=Remember this connection", state="detached", timeout=20000)

    tree = page.get_by_role("group", name="Cassandra objects")
    node = lambda name: tree.get_by_role("button", name=name, exact=True)
    main = page.locator("main")

    expect(node("events")).to_be_visible()  # the configured keyspace starts open
    expect(node("system_schema")).to_have_count(0)
    tree.get_by_label("Show system keyspaces").check()
    expect(node("system_schema")).to_be_visible()
    tree.get_by_label("Show system keyspaces").uncheck()

    node("empty_e2e").click()
    expect(tree.get_by_text("No tables in this keyspace.")).to_be_visible()

    node("events").click()
    expect(main.get_by_test_id("cassandra-primary-key")).to_have_text("PRIMARY KEY ((tenant, region), day, at)")
    expect(main.locator("tbody tr")).to_have_text([
        "tenanttextPartition key", "regiontextPartition key", "daydateClustering keyDESC",
        "attimestampClustering keyASC", "ownertextStatic", "payloadtextRegular",
    ])

    page.get_by_label("Filter objects").fill("even")
    expect(node("events")).to_be_visible()
    expect(node("empty_e2e")).to_have_count(0)
    page.get_by_label("Filter objects").fill("")

    cql("CREATE TABLE shop_e2e.notes (id uuid PRIMARY KEY, body text)")
    tree.get_by_role("button", name="Refresh keyspaces and tables").click()
    node("notes").click()
    expect(main.get_by_test_id("cassandra-primary-key").filter(visible=True)).to_have_text("PRIMARY KEY (id)")

    cql("DROP TABLE shop_e2e.notes")
    main.get_by_role("button", name="Refresh schema").filter(visible=True).click()
    expect(main.get_by_role("alert")).to_contain_text("does not exist")
    expect(main.locator("tbody tr").filter(visible=True)).to_have_count(0)
    tree.get_by_role("button", name="Refresh keyspaces and tables").click()
    expect(node("notes")).to_have_count(0)

    page.get_by_role("button", name="Disconnect", exact=True).click()
    expect(tree).to_have_count(0)
    expect(page.get_by_role("tab")).to_have_count(0)
    browser.close()

assert not errors, errors
print("Cassandra browser checks passed")
