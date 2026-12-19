"""Exercise the downloaded offline kit in a fresh browser without Jira or a microphone."""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import os
import re
import sys

from playwright.sync_api import expect, sync_playwright


def exercise(context, folder):
    start = context.new_page()
    start.goto((folder / "START-HERE.html").as_uri())
    with context.expect_page() as opened:
        start.get_by_role("link", name="Open the offline meeting").click()
    page = opened.value
    page.set_default_timeout(7000)
    expect(page).to_have_url((folder / "VIVIC-Relay.html").as_uri())

    def button(label):
        return page.get_by_role("button", name=label, exact=True)

    def click(label):
        button(label).click()

    preview = page.locator("h3", has_text="Comment preview").locator("+ .box")
    click("Try read-only example")
    expect(preview).to_contain_text("25%")
    click("Interrupt with a correction")
    expect(preview).to_contain_text(re.compile("Android.*5%.*iOS"))
    expect(preview).not_to_contain_text("25%")
    expect(page.locator("body")).to_contain_text("DEMO-319")
    expect(button("Simulate post")).to_have_count(0)
    click("Exit example")
    page.locator("#importer summary").click()
    page.locator("#events").set_input_files(folder / "release-decision.jsonl")
    expect(button("Check this turn")).to_have_count(1)
    click("Check this turn")
    expect(preview).to_contain_text(re.compile("Android.*5%.*iOS.*1%"))
    expect(preview).not_to_contain_text("25%")
    print("PASS correction, blocked release and five-turn import")

    page.reload()
    click("What’s blocking us?")
    click("Check latest handoff")
    first = page.get_by_text("Simulation · Proposal · Comment 1", exact=True)
    expect(first).to_be_visible()
    click("Who owns it?")
    expect(first).to_be_visible()
    click("Simulate acceptance as Sam")
    accepted = page.get_by_text(re.compile(r"Sam.*accepted · .+"))
    expect(accepted).to_be_visible()
    click("Who owns it?")
    expect(page.locator("#reply")).to_contain_text("Sam accepted the proposal in comment 1")
    page.locator("#draft").fill("Wait, hold both platforms until QA signs off.")
    click("Add turn")
    click("Check this turn")
    expect(preview).to_contain_text("QA signs off")
    click("Simulate post")
    second = page.get_by_text("Simulation · Proposal · Comment 2", exact=True)
    expect(page.locator("#receipt")).to_contain_text("Last simulated comment · 2")
    click("Clear session")
    click("Check latest handoff")
    expect(second).to_be_visible()
    expect(accepted).to_have_count(0)
    expect(button("Simulate acceptance as Sam")).to_be_enabled()
    print("PASS simulated acceptance stays on comment 1 after comment 2")

    # Fill the transcript via the real form, then type a correction that
    # cannot fit. Neither old action should survive the omitted statement.
    for path in ("proposal", "receipt"):
        page.reload()
        draft = page.locator("#draft")
        expect(draft).to_be_enabled()
        draft.evaluate("""(input,count)=>{
            for(let i=0;i<count;i++){
                input.value="Yes.";
                input.form.requestSubmit();
            }
        }""", 199 if path == "proposal" else 200)
        if path == "proposal":
            draft.fill("Both platforms at 25%.")
            click("Add turn")
            click("Check this turn")
            expect(button("Simulate post")).to_be_enabled()
        else:
            click("Check latest handoff")
            expect(button("Simulate acceptance as Sam")).to_be_enabled()
        correction = "Wait, hold both platforms."
        draft.fill(correction)
        click("Add turn")
        expect(page.locator("#phase")).to_have_text("Meeting full")
        for label in ("Check latest handoff", "Check this turn", "Simulate acceptance as Sam", "Simulate post"):
            expect(button(label)).to_have_count(0)
        expect(draft).to_have_value(correction)
        click("Clear session")
        expect(draft).to_have_value(correction)
        click("Add turn")
        click("Check this turn")
        expect(preview).to_contain_text("hold both platforms")
        expect(preview).not_to_contain_text("25%")
        print("PASS full meeting retires the old", path, "and keeps the unrecorded draft")


if __name__ == "__main__":
    archive = Path(sys.argv[1] if len(sys.argv) > 1 else "demo/Relay-review.zip")
    with TemporaryDirectory() as tmp, ZipFile(archive) as kit, sync_playwright() as pw:
        folder = Path(tmp).resolve()
        for name in ("START-HERE.html", "VIVIC-Relay.html", "release-decision.jsonl"):
            (folder / name).write_bytes(kit.read(name))
        browser = pw.chromium.launch(channel=os.getenv("RELAY_BROWSER"))
        try:
            context = browser.new_context(offline=True, permissions=[])
            errors = []
            context.on("request", lambda req: errors.append(req.url) if req.url.startswith(("http:", "https:")) else None)
            context.on("page", lambda page: page.on("pageerror", lambda exc: errors.append(str(exc))))
            exercise(context, folder)
            if errors:
                raise RuntimeError(errors)
            print("PASS no HTTP requests or uncaught page errors")
        finally:
            browser.close()
