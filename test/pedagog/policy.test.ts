import { promises as fs } from "fs"
import * as os from "os"
import * as path from "path"
import { Page } from "@playwright/test"
import { describe, test, expect } from "../e2e/baseFixture"
import { CodeServer, CodeServerPage } from "../e2e/models/CodeServer"

// Terminal shells that log how they were started, then run bash: the policy's stand-in for
// pedagog's recording wrapper, and the student's own.
const shellDir = path.join(os.tmpdir(), "pedagog-checks-shells")
const shellLog = path.join(shellDir, "started.log")
const policyShell = path.join(shellDir, "policy-shell")
const studentShell = path.join(shellDir, "student-shell")

// The policy file pedagog's workspace recipe writes (platforms/ubuntu-22/workspace.yaml in
// pedagog-org/recipes, with ai off). The workflow makes its folder writable for these tests.
const policyFile = process.env.PEDAGOG_POLICY_FILE || "/etc/vscode/policy.json"
const policies = {
  AllowedExtensions: { "llvm-vs-code-extensions.vscode-clangd": true },
  DisableAIFeatures: true,
  ChatPluginsEnabled: false,
  Claude3PIntegration: false,
  Codex3PIntegration: false,
  ChatAgentMode: false,
  TelemetryLevel: "off",
  UpdateMode: "none",
  EnableFeedback: false,
  // The terminal profiles, locked so every terminal and task starts through pedagog's shell.
  TerminalProfilesLinux: { pedagog: { path: policyShell } },
  TerminalDefaultProfileLinux: "pedagog",
  TerminalAutomationProfileLinux: { path: policyShell },
}

// What a student might set in their own settings.json; each is the opposite of the policy.
const userSettings = {
  "telemetry.telemetryLevel": "all",
  "update.mode": "manual",
  "chat.disableAIFeatures": false,
  "terminal.integrated.profiles.linux": { student: { path: studentShell } },
  "terminal.integrated.defaultProfile.linux": "student",
  "terminal.integrated.automationProfile.linux": { path: studentShell },
}

const terminalSettings = [
  "terminal.integrated.defaultProfile.linux",
  "terminal.integrated.automationProfile.linux",
  "terminal.integrated.profiles.linux",
]
const task = { label: "pedagog-task", type: "shell", command: "echo pedagog-task-ran", problemMatcher: [] }

const aiCommand = "Use AI Features with Copilot for free..."
const evidenceDir = path.join(__dirname, "../test-results/pedagog-evidence")

async function writeUserSettings(codeServer: CodeServer): Promise<void> {
  // Spawning seeds User/settings.json, so spawn first and then add to it.
  await codeServer.address()
  const file = path.join(await codeServer.workspaceDir, "User/settings.json")
  const seeded = JSON.parse(await fs.readFile(file, "utf8"))
  await fs.writeFile(file, JSON.stringify({ ...seeded, ...userSettings }), "utf8")
}

async function writeShells(): Promise<void> {
  await fs.mkdir(shellDir, { recursive: true })
  for (const [file, name] of [
    [policyShell, "policy"],
    [studentShell, "student"],
  ]) {
    await fs.writeFile(file, `#!/bin/sh\nprintf '%s %s\\n' ${name} "$*" >> ${shellLog}\nexec /bin/bash "$@"\n`, {
      mode: 0o755,
    })
  }
  await fs.rm(shellLog, { force: true })
}

async function writeTask(codeServer: CodeServer): Promise<void> {
  const dir = path.join(await codeServer.workspaceDir, ".vscode")
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, "tasks.json"), JSON.stringify({ version: "2.0.0", tasks: [task] }), "utf8")
}

async function shellsStarted(): Promise<string> {
  return fs.readFile(shellLog, "utf8").catch(() => "")
}

async function runTask(codeServerPage: CodeServerPage): Promise<void> {
  await codeServerPage.executeCommandViaMenus("Tasks: Run Task")
  await codeServerPage.page.waitForSelector(".quick-input-widget:focus-within")
  await codeServerPage.page.keyboard.type(task.label)
  await codeServerPage.page.locator(".quick-input-list .monaco-list-row", { hasText: task.label }).first().click()
}

async function screenshot(page: Page, name: string): Promise<void> {
  await fs.mkdir(evidenceDir, { recursive: true })
  await page.screenshot({ path: path.join(evidenceDir, `${name}.png`) })
}

async function openSettings(codeServerPage: CodeServerPage): Promise<void> {
  await codeServerPage.navigateMenus(["File", "Preferences", "Settings"])
  await codeServerPage.page.waitForSelector(".settings-editor")
}

async function searchSettings(page: Page, query: string): Promise<void> {
  await page.locator(".settings-editor .suggest-input-container").click()
  await page.keyboard.press("Control+A")
  await page.keyboard.type(query)
  await expect(page.locator(".settings-editor .setting-item-contents").first()).toBeVisible()
}

async function openCommandPalette(codeServerPage: CodeServerPage, query: string): Promise<void> {
  await codeServerPage.navigateMenus(["View", "Command Palette..."])
  await codeServerPage.page.waitForSelector(".quick-input-widget:focus-within")
  await codeServerPage.page.keyboard.type(query)
}

describe("pedagog: without policy.json", ["--disable-workspace-trust"], {}, (codeServer) => {
  test.beforeAll(async () => {
    await fs.rm(policyFile, { force: true })
    await writeShells()
    await writeUserSettings(codeServer)
    await writeTask(codeServer)
  })

  test("the user's settings apply", async ({ codeServerPage }) => {
    const page = codeServerPage.page
    await openSettings(codeServerPage)
    await searchSettings(page, "telemetry.telemetryLevel")
    const telemetry = page.getByLabel("telemetry.telemetryLevel")
    await expect(telemetry).toHaveValue("all")
    await expect(telemetry).toBeEnabled()
    await expect(page.getByText("Managed by your organization")).toHaveCount(0)
    await screenshot(page, "control-settings")
  })

  test("the AI command is offered", async ({ codeServerPage }) => {
    const page = codeServerPage.page
    await openCommandPalette(codeServerPage, aiCommand)
    await expect(page.locator(".quick-input-list .monaco-list-row", { hasText: aiCommand })).toBeVisible()
    await screenshot(page, "control-command-palette")
  })

  test("a new terminal and a task start through the student's profiles", async ({ codeServerPage }) => {
    await fs.rm(shellLog, { force: true })
    await codeServerPage.focusTerminal()
    await expect.poll(shellsStarted, { timeout: 30000 }).toMatch(/^student /m)
    await runTask(codeServerPage)
    await expect.poll(shellsStarted, { timeout: 30000 }).toMatch(/^student .*pedagog-task-ran/m)
    expect(await shellsStarted()).not.toMatch(/^policy /m)
    await screenshot(codeServerPage.page, "control-terminal-and-task")
  })
})

describe("pedagog: with policy.json", ["--disable-workspace-trust"], {}, (codeServer) => {
  test.beforeAll(async () => {
    await fs.mkdir(path.dirname(policyFile), { recursive: true })
    await fs.writeFile(policyFile, JSON.stringify(policies), "utf8")
    await writeShells()
    await writeUserSettings(codeServer)
    await writeTask(codeServer)
  })

  test.afterAll(async () => {
    await fs.rm(policyFile, { force: true })
  })

  test("pinned settings are managed and the user's values don't apply", async ({ codeServerPage }) => {
    const page = codeServerPage.page
    await openSettings(codeServerPage)

    const pinned: Array<[string, string]> = [
      ["telemetry.telemetryLevel", "off"],
      ["update.mode", "none"],
    ]
    for (const [id, value] of pinned) {
      await searchSettings(page, id)
      const control = page.getByLabel(id)
      await expect(control).toHaveValue(value)
      await expect(control).toBeDisabled()
      await expect(page.getByText("Managed by your organization").first()).toBeVisible()
      await screenshot(page, `policy-${id}`)
    }

    await searchSettings(page, "chat.disableAIFeatures")
    const row = page.locator(".settings-editor .setting-item-contents", { hasText: "Managed by your organization" })
    await expect(row.first()).toBeVisible()
    await expect(row.first().locator('[role="checkbox"]')).toHaveAttribute("aria-checked", "true")
    await screenshot(page, "policy-chat.disableAIFeatures")
  })

  test("the terminal profile settings are managed", async ({ codeServerPage }) => {
    const page = codeServerPage.page
    await openSettings(codeServerPage)
    for (const id of terminalSettings) {
      await searchSettings(page, id)
      await expect(
        page.locator(".settings-editor .setting-item-contents", { hasText: "Managed by your organization" }).first(),
      ).toBeVisible()
      await screenshot(page, `policy-${id}`)
    }
  })

  test("a new terminal and a task start through the policy's profiles", async ({ codeServerPage }) => {
    await fs.rm(shellLog, { force: true })
    await codeServerPage.focusTerminal()
    await expect.poll(shellsStarted, { timeout: 30000 }).toMatch(/^policy /m)
    await runTask(codeServerPage)
    await expect.poll(shellsStarted, { timeout: 30000 }).toMatch(/^policy .*pedagog-task-ran/m)
    expect(await shellsStarted()).not.toMatch(/^student /m)
    await screenshot(codeServerPage.page, "policy-terminal-and-task")
    await fs.writeFile(path.join(evidenceDir, "policy-shells-started.log"), await shellsStarted())
  })

  test("the AI command is hidden", async ({ codeServerPage }) => {
    const page = codeServerPage.page
    await openCommandPalette(codeServerPage, aiCommand)
    // The palette lists similar commands instead, so wait for the list before checking it.
    await expect(page.locator(".quick-input-list .monaco-list-row").first()).toBeVisible()
    await expect(page.locator(".quick-input-list .monaco-list-row", { hasText: aiCommand })).toHaveCount(0)
    await screenshot(page, "policy-command-palette")
  })

  test("the About dialog reports the VS Code in lib/vscode/product.json", async ({ codeServerPage }) => {
    const entry = process.env.CODE_SERVER_TEST_ENTRY || "."
    const product = JSON.parse(await fs.readFile(path.join(entry, "lib/vscode/product.json"), "utf8"))
    await codeServerPage.navigateMenus(["Help", "About"])
    const dialog = codeServerPage.page.locator('div[role="dialog"]', { hasText: "code-server:" })
    await expect(dialog).toContainText(`Code: ${product.version}`)
    await screenshot(codeServerPage.page, "about")
  })
})
