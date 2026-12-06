/**
 * State matrix for the browser audit (design-system §12).
 *
 * A state is a reachable screen plus the marker that proves it rendered. States are
 * reached through the real UI where interactions are required (the Add-batch wizard),
 * never by mutating internal state.
 */

import { settlePage } from "./page-audit.mjs";

const addBatchPath = "/tanam/baharu";

async function clickByText(page, patterns, { selectors = "button, [role=button], a, .chip, .segment, .row, label", timeoutMs = 4_000 } = {}) {
  const list = patterns.map((pattern) => (pattern instanceof RegExp ? pattern.source : pattern));
  const flags = patterns.filter((pattern) => pattern instanceof RegExp).map((pattern) => pattern.flags.replace(/[gy]/g, "")).join("") || "i";
  const result = await page.evaluate(
    ({ selectors: selector, list: patternsList, flags: flagsString }) => {
      const patterns = patternsList.map((source) => new RegExp(source, flagsString));
      const isVisible = (el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (rect.width <= 0 || rect.height <= 0 || style.display === "none" || style.visibility === "hidden") return false;
        return !el.closest('[aria-hidden="true"]');
      };
      const candidates = [];
      for (const el of document.querySelectorAll(selector)) {
        if (!isVisible(el)) continue;
        const text = (el.innerText || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
        if (!text) continue;
        for (const pattern of patterns) {
          if (!pattern.test(text)) continue;
          const exact = text.toLowerCase() === pattern.source.toLowerCase();
          candidates.push({ el, text, score: exact ? 3 : text.toLowerCase().startsWith(pattern.source.toLowerCase()) ? 2 : 1 });
          break;
        }
      }
      if (!candidates.length) return null;
      candidates.sort((a, b) => b.score - a.score);
      candidates[0].el.click();
      return candidates[0].text.slice(0, 80);
    },
    { selectors, list, flags },
  );
  if (!result) {
    const error = await page.evaluate(() => document.body?.innerText?.replace(/\s+/g, " ").slice(0, 400) || "");
    throw new Error(`Could not find clickable element matching ${patterns.map(String).join(" | ")} (page text: ${error})`);
  }
  await settlePage(page, { timeoutMs: 1_500 });
  return result;
}

async function waitForMarker(page, testid, timeoutMs = 8_000) {
  await page.waitForSelector(`[data-testid="${testid}"]`, { visible: true, timeout: timeoutMs });
}

/**
 * Build the audited states for the seeded fixture.
 * @param {{system1Id:string, batchAId:string, systemName?:string}} fixture
 */
export function buildStates(fixture) {
  const systemName = fixture.systemName || "Sistem Balkoni QA";

  const reachWizardStep = (targetStep) => async (page) => {
    if (targetStep === 1) return "add-step-1";
    // Step 1 → 2: pick the seeded system (some builds pre-select a single system) then Next.
    if (targetStep >= 2) {
      await page.waitForSelector('[data-testid="add-step-1"]', { visible: true, timeout: 10_000 });
      await clickByText(page, [systemName], { selectors: '[data-testid="system-row"], .row, button, label' }).catch(() => null);
      await page.click('[data-testid="add-next"]');
      await waitForMarker(page, "add-step-2");
    }
    if (targetStep >= 3) {
      // Step 2 → 3: choose the first available crop tile, then Next.
      const clicked = await page
        .evaluate(() => {
          const candidates = [...document.querySelectorAll('[data-testid="crop-list"] button, [data-testid="crop-list"] [role="button"], .crop-tile, .chip')];
          for (const el of candidates) {
            const rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              el.click();
              return (el.innerText || "").trim().slice(0, 60);
            }
          }
          return null;
        })
        .catch(() => null);
      if (!clicked) {
        await clickByText(page, [/Kangkung/i, /Sawi/i], { selectors: "button, .chip, .crop-tile, [role=button]" }).catch(() => null);
      }
      await page.click('[data-testid="add-next"]');
      await waitForMarker(page, "add-step-3");
    }
    return `add-step-${targetStep}`;
  };

  /**
   * Invite-only login steps (identify → password / create-password). These are audited on
   * a small viewport subset only: /api/auth/identify is rate limited 10/5min per IP+email.
   */
  const typeInto = async (page, testid, value) => {
    await page.waitForSelector(`[data-testid="${testid}"]`, { visible: true, timeout: 15_000 });
    await page.click(`[data-testid="${testid}"]`);
    await page.type(`[data-testid="${testid}"]`, value, { delay: 4 });
  };
  const identify = async (page, email) => {
    await typeInto(page, "auth-email", email);
    await page.click('[data-testid="auth-submit"]');
  };
  const authFlow = [
    {
      id: "login-password",
      label: "Login — identify → password step",
      path: "/masuk",
      waitFor: '[data-testid="page-masuk"]',
      context: "anonymous",
      authFlow: true,
      auditViewports: ["390", "1440"],
      screenshot: true,
      reach: async (page) => {
        await identify(page, fixture.account.email);
        await page.waitForSelector('[data-testid="auth-password"]', { visible: true, timeout: 20_000 });
        return "password-step";
      },
    },
  ];
  if (fixture.memberEmail) {
    authFlow.push({
      id: "login-setup",
      label: "Login — invited member create-password step",
      path: "/masuk",
      waitFor: '[data-testid="page-masuk"]',
      context: "anonymous",
      authFlow: true,
      auditViewports: ["390", "1440"],
      screenshot: true,
      reach: async (page) => {
        await identify(page, fixture.memberEmail);
        await page.waitForSelector('[data-testid="auth-confirm-password"]', { visible: true, timeout: 20_000 });
        return "setup-step";
      },
    });
  }

  return [
    {
      id: "hari-ini",
      label: "Hari Ini (data, tasks + zero-gap)",
      path: "/",
      waitFor: '[data-testid="page-hari-ini"]',
      screenshot: true,
    },
    {
      id: "sistem-list",
      label: "Sistem list",
      path: "/sistem",
      waitFor: '[data-testid="page-sistem"]',
      screenshot: true,
    },
    {
      id: "system-detail",
      label: "System detail",
      path: `/sistem/${fixture.system1Id}`,
      waitFor: '[data-testid="page-system-detail"]',
      screenshot: true,
    },
    {
      id: "batch-detail",
      label: "Batch detail",
      path: `/batch/${fixture.batchAId}`,
      waitFor: '[data-testid="page-batch"]',
      screenshot: true,
    },
    {
      id: "add-batch-step1",
      label: "Tambah batch — step 1",
      path: addBatchPath,
      waitFor: '[data-testid="page-add-batch"]',
      reach: reachWizardStep(1),
    },
    {
      id: "add-batch-step2",
      label: "Tambah batch — step 2",
      path: addBatchPath,
      waitFor: '[data-testid="page-add-batch"]',
      reach: reachWizardStep(2),
    },
    {
      id: "add-batch-step3",
      label: "Tambah batch — step 3",
      path: addBatchPath,
      waitFor: '[data-testid="page-add-batch"]',
      reach: reachWizardStep(3),
    },
    {
      id: "tanam",
      label: "Tanam (batches + crops)",
      path: "/tanam",
      waitFor: '[data-testid="page-tanam"]',
      screenshot: true,
    },
    {
      id: "tetapan",
      label: "Tetapan",
      path: "/tetapan",
      waitFor: '[data-testid="page-tetapan"]',
      screenshot: true,
    },
    {
      id: "login",
      label: "Login — invite-only email step",
      path: "/masuk",
      waitFor: '[data-testid="page-masuk"]',
      context: "anonymous",
      screenshot: true,
    },
    ...authFlow,
  ];
}

export async function reachState(page, state, fixture) {
  if (state.reach) {
    const reached = await state.reach(page);
    return reached;
  }
  return null;
}

export async function prefillWizardDate(page, value) {
  // Date inputs are controlled React fields; setting .value directly needs the native setter.
  const result = await page.evaluate((dateValue) => {
    const input = document.querySelector('[data-testid="add-date"]');
    if (!input) return { ok: false, reason: "add-date not found" };
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    descriptor.set.call(input, dateValue);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    return { ok: true, value: input.value, type: input.getAttribute("type") };
  }, value);
  return result;
}
