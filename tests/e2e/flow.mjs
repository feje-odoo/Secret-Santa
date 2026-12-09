// End-to-end walkthrough of the main journey against the local stack:
// sign in, onboard, create a group, invite by link, join, wishlist, draw,
// reveal, mark gifts, complete, the company page (country filter, asking to
// join, organiser approval) and admin. Saves screenshots.
//
//   node scripts/local-stack.mjs --fresh   # in one terminal
//   npm run dev                            # in another
//   node tests/e2e/flow.mjs [outDir]
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

// Playwright is not a project dependency (it is large). Install it with
// `npm i -g playwright && npx playwright install chromium`, or locally.
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const APP = process.env.APP_URL ?? 'http://localhost:5173/';
const OUT = process.argv[2] ?? 'test-results/e2e';
const SCALE = Number(process.env.SCALE ?? 1);
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const run = Date.now().toString(36);
const shot = async (page, name) => {
  await page.waitForTimeout(700); // let entry animations settle
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
};

async function person(name, { mobile = false, dept = 'Sales', country = 'Belgium', admin = false } = {}) {
  const ctx = await browser.newContext(mobile ? { ...devices['iPhone 13'] } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: SCALE });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => console.error(`[${name}] page error:`, e.message));
  const email = admin ? 'admin@example.com' : `${name.toLowerCase()}.${run}@example.com`;
  return { name, page, email, dept, country };
}

// The Google button: "Log in with your … account" on the start page,
// "Continue with Google" on the sign-in page.
const googleButton = (page) => page.getByRole('button', { name: /log in with your|continue with google/i });

// Signs in through the local stack's stand-in Google page.
async function googleAccount(page, email, { name = '', personal = false } = {}) {
  await googleButton(page).click();
  await page.getByRole('heading', { name: /choose an account/i }).waitFor();
  await page.getByLabel('Email').fill(email);
  if (name) await page.getByLabel('Name').fill(name);
  if (personal) await page.getByLabel(/personal google account/i).check();
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function signIn(p, startUrl = APP) {
  const { page } = p;
  await page.goto(startUrl);
  await googleButton(page).first().waitFor();
  await googleAccount(page, p.email, { name: `${p.name} (from Google)` });
  const setup = page.getByRole('heading', { name: /set up your profile/i });
  await setup.or(page.getByRole('navigation', { name: 'Main' })).first().waitFor();
  if (await setup.isVisible()) {
    // The name Google gave is suggested; people can change it.
    const field = page.getByRole('textbox', { name: 'Your name' });
    if ((await field.inputValue()) !== `${p.name} (from Google)`) throw new Error('Google name was not suggested');
    await field.fill(p.name);
    await page.getByRole('textbox', { name: 'Country' }).fill(p.country);
    await page.getByRole('textbox', { name: /^team/i }).fill(p.dept);
    await page.getByRole('tab', { name: 'Festive' }).click();
    await page.getByRole('button', { name: '🎅' }).first().click();
    await page.getByRole('button', { name: 'Gold foil' }).click();
    await page.getByRole('button', { name: '✨' }).click();
    if (p.name === 'Olive') await shot(page, '02a-profile-setup');
    const t0 = Date.now();
    await page.getByRole('button', { name: /let’s go/i }).click();
    await page.getByRole('navigation', { name: 'Main' }).waitFor();
    if (Date.now() - t0 > 1500) throw new Error(`"Let's go" took ${Date.now() - t0} ms`);
  }
  // The token must not be left in the address bar.
  if (page.url().includes('id_token')) throw new Error('ID token left in the URL');
}

const step = (msg) => console.log(`• ${msg}`);

try {
  // --- Organiser -----------------------------------------------------------
  const olive = await person('Olive', { dept: 'Sales' });
  await olive.page.goto(APP);
  await olive.page.getByRole('heading', { level: 1, name: /secret santa/i }).waitFor();
  await shot(olive.page, '01-landing');
  await olive.page.goto(`${APP}#/signin`);
  await googleButton(olive.page).waitFor();
  await shot(olive.page, '01b-signin');
  await googleAccount(olive.page, 'someone@gmail.com', { personal: true });
  await olive.page.getByText(/this app is for colleagues only/i).waitFor();
  step('outside domain rejected');
  await googleAccount(olive.page, 'olive@example.com', { personal: true });
  await olive.page.getByText(/not a personal google account/i).waitFor();
  step('personal Google account with a work address rejected');
  await olive.page.goto(APP);
  await signIn(olive);
  // Home after signing in is the company page.
  await olive.page.getByRole('heading', { name: /secret santa at/i }).waitFor();
  await olive.page.getByText('Start your own group').waitFor();
  await shot(olive.page, '02-company-empty');
  step('organiser signed in and onboarded');

  await olive.page.getByRole('link', { name: /start a group/i }).first().click();
  await olive.page.getByLabel('Group name').fill('Sales Team Elves');
  const exchange = new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10);
  await olive.page.getByLabel('Exchange date').fill(exchange);
  await olive.page.getByLabel('Budget from').fill('10');
  await olive.page.getByLabel('Budget up to').fill('20');
  await olive.page.getByLabel('Team (optional)').fill('Sales');
  if ((await olive.page.getByLabel('Country').inputValue()) !== 'Belgium') throw new Error('group country should default to mine');
  await shot(olive.page, '03-create-group');
  await olive.page.getByRole('button', { name: /create group/i }).click();
  await olive.page.getByRole('heading', { name: 'Sales Team Elves' }).waitFor();
  const invite = await olive.page.getByLabel('Invite link').inputValue();
  await shot(olive.page, '04-group-open');
  step(`group created, invite ${invite.slice(0, 50)}…`);

  // --- Members join via the link -------------------------------------------
  const members = [
    await person('Sam', { mobile: true, dept: 'Sales' }),
    await person('Priya', { dept: 'Marketing', country: 'india' }),
    await person('Tom', { dept: 'Sales' }),
  ];
  for (const m of members) {
    await signIn(m, invite);
    await m.page.getByRole('heading', { name: 'Sales Team Elves' }).waitFor();
    if (m.name === 'Sam') await shot(m.page, '05-join-mobile');
    await m.page.getByRole('button', { name: /join sales team elves/i }).click();
    await m.page.getByRole('heading', { name: /^People/ }).waitFor();
    step(`${m.name} joined`);
  }

  // Sam fills in a wishlist on mobile.
  const sam = members[0];
  await sam.page.goto(`${APP}#/profile`);
  await sam.page.getByLabel('Wishlist').fill('Good coffee beans, a paperback thriller, fun socks (size 8)');
  await sam.page.getByLabel('I love').fill('Dark chocolate, houseplants');
  await sam.page.getByLabel('Please avoid').fill('Nuts');
  await sam.page.getByRole('button', { name: /save wishlist/i }).click();
  await sam.page.getByText(/wishlist saved/i).waitFor();
  step('wishlist saved');

  // --- Draw ------------------------------------------------------------------
  await olive.page.reload();
  await olive.page.getByText(/4 taking part/).first().waitFor();
  await olive.page.getByText(/1 of 4 added a wishlist/).waitFor();
  await shot(olive.page, '05b-draw-planner');
  await olive.page.getByRole('button', { name: /draw names now/i }).click();
  await olive.page.getByRole('dialog').getByRole('button', { name: 'Draw names' }).click();
  await olive.page.getByRole('heading', { name: /you’re gifting|the names are drawn/i }).first().waitFor();
  step('draw done');

  // Sam unwraps on mobile.
  await sam.page.goto(`${APP}#/groups`);
  await sam.page.getByText(/unwrap your match/i).first().click();
  await sam.page.getByRole('button', { name: /unwrap to see who you are gifting/i }).waitFor();
  await shot(sam.page, '06-reveal-wrapped-mobile');
  await sam.page.getByRole('button', { name: /unwrap to see who you are gifting/i }).click();
  await sam.page.locator('.reveal-tag').waitFor();
  await sam.page.waitForTimeout(800);
  await shot(sam.page, '07-reveal-open-mobile');
  await sam.page.getByRole('button', { name: /wishlist →/ }).click();
  await sam.page.getByText('You’re gifting').first().waitFor();
  await shot(sam.page, '08-assignment-mobile');
  // Default reveal mode: once Sam has unwrapped, Sam sees everyone's matches.
  await sam.page.getByRole('heading', { name: /who’s gifting whom/i }).waitFor();
  await sam.page.getByRole('heading', { name: /who’s gifting whom/i }).scrollIntoViewIfNeeded();
  await shot(sam.page, '08b-everyone-matches-mobile');
  step('reveal works');

  // Everyone gives, then receives.
  const everyone = [olive, ...members];
  for (const p of everyone) {
    await p.page.goto(`${APP}#/groups`);
    await p.page.locator('.gift-tag-link').first().click();
    const unwrap = p.page.getByRole('button', { name: /unwrap to see/i });
    const handed = p.page.getByRole('button', { name: /i’ve handed it over/i });
    await unwrap.or(handed).first().waitFor();
    if (await unwrap.isVisible()) {
      await unwrap.click();
      await p.page.getByRole('button', { name: /wishlist →/ }).click();
    }
    await p.page.getByRole('button', { name: /i’ve handed it over/i }).click();
    await p.page.locator('.gift-step.done').nth(1).waitFor();
  }
  await olive.page.reload();
  await olive.page.getByRole('heading', { name: /group progress/i }).waitFor();
  await shot(olive.page, '09-group-drawn-desktop');
  for (const p of everyone) {
    await p.page.reload();
    await p.page.getByRole('button', { name: /i received my gift/i }).click();
    await p.page.getByRole('heading', { name: /you got your gift|who gifted whom/i }).first().waitFor();
  }
  await olive.page.reload();
  await olive.page.getByRole('heading', { name: /who gifted whom/i }).waitFor();
  await olive.page.waitForTimeout(1800);
  await shot(olive.page, '10-completed');
  await olive.page.getByRole('radio', { name: '5 out of 5' }).click();
  step('group completed and rated');

  // --- Company page: another group in another country ------------------------
  const priya = members[1];
  await priya.page.goto(`${APP}#/groups/new`);
  await priya.page.getByLabel('Group name').fill('Pune Mince Pies');
  await priya.page.getByLabel('Exchange date').fill(exchange);
  if ((await priya.page.getByLabel('Country').inputValue()) !== 'India') throw new Error('country should be tidied to "India"');
  await priya.page.getByRole('button', { name: /create group/i }).click();
  await priya.page.getByRole('heading', { name: 'Pune Mince Pies' }).waitFor();
  // Organisers can schedule the draw from the group page.
  await priya.page.getByLabel('Draw automatically on').fill(new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10));
  await priya.page.getByRole('button', { name: 'Save' }).click();
  await priya.page.getByText(/names will be drawn automatically/i).first().waitFor();
  step('second group created in India with a draw date');

  const vera = await person('Vera', { dept: 'Marketing', country: 'India' });
  await signIn(vera);
  await vera.page.getByRole('heading', { name: /secret santa at/i }).waitFor();
  const dashText = await vera.page.locator('main').innerText();
  for (const n of ['Olive', 'Sam', 'Priya', 'Tom']) {
    if (dashText.includes(n)) throw new Error(`company page leaks a name: ${n}`);
  }
  await vera.page.getByRole('button', { name: /all groups|^all$/i }).first().click();
  await shot(vera.page, '11-company');
  await vera.page.getByRole('button', { name: /^India/ }).click();
  await vera.page.locator('.gcard-grid').getByText('Pune Mince Pies').first().waitFor();
  if (await vera.page.locator('.gcard-grid').getByText('Sales Team Elves').count()) throw new Error('country filter did not filter');
  await shot(vera.page, '11b-company-india');
  step('company page shows no names, and filters by country');

  // Vera asks to join; Priya approves.
  await vera.page.locator('.gcard', { hasText: 'Pune Mince Pies' }).getByRole('button', { name: 'Ask to join' }).click();
  await vera.page.getByText(/request sent/i).first().waitFor();
  await shot(vera.page, '11c-request-sent');
  await priya.page.reload();
  await priya.page.getByRole('heading', { name: /asking to join/i }).waitFor();
  await shot(priya.page, '11d-organiser-requests');
  await priya.page.getByRole('button', { name: 'Accept' }).click();
  await priya.page.getByText('Vera is in!').waitFor();
  await vera.page.goto(`${APP}#/notifications`);
  await vera.page.getByText(/your request to join "pune mince pies" was accepted/i).click();
  await vera.page.getByRole('heading', { name: 'Pune Mince Pies' }).waitFor();
  await vera.page.getByRole('heading', { name: /names are drawn on/i }).waitFor();
  await shot(vera.page, '11e-member-waiting');
  step('request to join approved by the organiser');

  // --- Admin -----------------------------------------------------------------
  const admin = await person('Ada', { admin: true, dept: 'People' });
  await signIn(admin);
  await admin.page.goto(`${APP}#/admin`);
  await admin.page.getByRole('heading', { name: /season goals/i }).waitFor();
  await shot(admin.page, '12-admin');
  await admin.page.goto(`${APP}#/settings`);
  await admin.page.getByRole('heading', { name: /your devices/i }).waitFor();
  await shot(admin.page, '13-settings');
  step('admin analytics render');
  console.log('\nE2E PASSED');
} catch (e) {
  console.error('\nE2E FAILED:', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
