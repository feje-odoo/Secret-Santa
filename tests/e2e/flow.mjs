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
    // Country is required and never guessed.
    const countryBox = page.getByRole('combobox', { name: 'Country' });
    if ((await countryBox.inputValue()) !== '') throw new Error('country should start empty');
    if (p.name === 'Olive') {
      await page.getByRole('button', { name: /let’s go/i }).click();
      await page.getByText(/add the country you’re based in/i).waitFor();
    }
    await countryBox.selectOption({ label: p.country });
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
  let t0 = Date.now();
  await olive.page.getByRole('button', { name: /create group/i }).click();
  await olive.page.getByRole('heading', { name: 'Sales Team Elves' }).waitFor();
  // The group arrives with the create answer: no spinner, no second load.
  await olive.page.getByLabel('Invite link').waitFor();
  if (Date.now() - t0 > 1500) throw new Error(`creating a group took ${Date.now() - t0} ms`);
  if (await olive.page.locator('.spinner').count()) throw new Error('group page showed a spinner after create');
  const invite = await olive.page.getByLabel('Invite link').inputValue();
  await shot(olive.page, '04-group-open');
  step(`group created, invite ${invite.slice(0, 50)}…`);

  // --- Members join via the link -------------------------------------------
  const members = [
    await person('Sam', { mobile: true, dept: 'Sales' }),
    await person('Priya', { dept: 'Marketing', country: 'India' }),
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

  // Members are nudged to write a wishlist, and anyone can share the link.
  const tom = members[2];
  await tom.page.locator('.wish-nudge').waitFor();
  await tom.page.getByRole('button', { name: /share invite link/i }).waitFor();
  await shot(tom.page, '05a-member-nudge');
  step('wishlist nudge and share link shown to members');

  // Sam fills in a wishlist on mobile.
  const sam = members[0];
  await sam.page.goto(`${APP}#/profile`);
  await sam.page.getByLabel('Wishlist').fill('Good coffee beans, a paperback thriller, fun socks (size 8)');
  await sam.page.getByLabel('I love').fill('Dark chocolate, houseplants');
  await sam.page.getByLabel('Please avoid').fill('Nuts');
  // A shopping link, pasted without https://, is tidied up.
  await sam.page.getByLabel('Shopping link 1').fill('www.flipkart.com/fun-socks');
  await sam.page.locator('.link-site').getByText('flipkart.com').waitFor();
  await sam.page.getByRole('button', { name: '+ Add another link' }).click();
  await sam.page.getByLabel('Shopping link 2').fill('not a link');
  await sam.page.getByRole('button', { name: /save wishlist/i }).click();
  await sam.page.getByText(/doesn’t look like a web address/).waitFor();
  await sam.page.getByRole('button', { name: 'Remove link 2' }).click();
  await sam.page.getByRole('button', { name: /save wishlist/i }).click();
  await sam.page.getByText(/wishlist saved/i).waitFor();
  // "Delete my data" is on the profile too, behind a typed confirmation.
  await sam.page.getByRole('button', { name: 'Delete my data' }).click();
  const delMine = sam.page.getByRole('dialog');
  if (await delMine.getByRole('button', { name: 'Delete everything' }).isEnabled()) throw new Error('delete enabled before typing DELETE');
  await delMine.getByRole('button', { name: 'Keep my data' }).click();
  await sam.page.goto(`${APP}#/groups`);
  await sam.page.goto(invite);
  await sam.page.getByRole('link', { name: /open the group/i }).click();
  await sam.page.getByRole('heading', { name: 'Sales Team Elves' }).waitFor();
  if (await sam.page.locator('.wish-nudge').count()) throw new Error('wishlist nudge still shown after saving one');
  step('wishlist saved, nudge gone');

  // --- Draw ------------------------------------------------------------------
  await olive.page.reload();
  await olive.page.getByText(/4 taking part/).first().waitFor();
  await olive.page.getByText(/1 of 4 added a wishlist/).waitFor();
  // Exclusions are front and centre before the draw.
  await olive.page.getByRole('button', { name: 'Set exclusions' }).click();
  const exDialog = olive.page.getByRole('dialog');
  await exDialog.getByLabel('Person').selectOption({ label: 'Sam' });
  await exDialog.getByLabel('shouldn’t gift').selectOption({ label: 'Tom' });
  await exDialog.getByRole('button', { name: 'Add exclusion' }).click();
  await exDialog.getByText(/Sam ↛ Tom/).waitFor();
  await exDialog.getByRole('button', { name: 'Done' }).click();
  await olive.page.locator('.exclusion-chips').getByText(/Sam/).waitFor();
  await shot(olive.page, '05b-draw-planner');
  step('exclusion set before the draw');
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
  // Default: matches stay secret until the end, so Sam can guess.
  await sam.page.getByText(/matches stay secret until the exchange closes/).waitFor();
  if (await sam.page.getByRole('heading', { name: /who’s gifting whom/i }).count()) throw new Error('pairings shown before the close');
  const guessCard = sam.page.locator('.guess-card');
  await guessCard.getByLabel('Your guess').selectOption({ label: 'Olive' });
  await guessCard.getByRole('button', { name: 'Lock in my guess' }).click();
  await guessCard.getByText(/Your guess: Olive/).waitFor();
  await guessCard.scrollIntoViewIfNeeded();
  await shot(sam.page, '08b-guess-mobile');
  step('reveal works, guess made');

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

  // Exactly one person (Sam's Santa) sees Sam's shopping link.
  let seeLink = 0;
  for (const p of everyone) {
    await p.page.reload();
    await p.page.getByRole('heading', { name: /group progress/i }).waitFor();
    seeLink += await p.page.locator('.wish-links a[href="https://www.flipkart.com/fun-socks"]').count();
  }
  if (seeLink !== 1) throw new Error(`shopping link seen by ${seeLink} people`);
  step('shopping link shown to the Santa only');

  // After the draw the organiser can still change the budget; members hear about it.
  await olive.page.getByRole('link', { name: 'Edit details' }).click();
  await olive.page.getByText(/names have been drawn, so who can join/i).waitFor();
  if (await olive.page.getByText('Who can see and join this group?').count()) throw new Error('visibility editable after the draw');
  await olive.page.getByLabel('Budget up to').fill('30');
  await shot(olive.page, '09b-edit-after-draw');
  await olive.page.getByRole('button', { name: 'Save changes' }).click();
  await olive.page.getByRole('heading', { name: /group progress/i }).waitFor();
  await members[0].page.goto(`${APP}#/notifications`);
  await members[0].page.getByText(/changed: the budget is now 10–30/i).waitFor();
  await members[0].page.goBack();
  step('details edited after the draw, members told');

  // Priya gets her gift first, says what it was and thanks her Santa.
  const priyaP = members[1];
  await priyaP.page.getByRole('button', { name: /i received my gift/i }).click();
  await priyaP.page.getByLabel('What did you get?').fill('Fluffy socks and a mystery novel');
  await priyaP.page.getByLabel('Thank your Secret Santa').fill('Thank you, mystery elf! I love them.');
  await priyaP.page.getByRole('button', { name: 'Save and send thanks' }).click();
  await priyaP.page.getByText(/your santa will get your note/i).waitFor();
  await priyaP.page.locator('.gift-feed').getByText('Fluffy socks and a mystery novel').waitFor();
  await priyaP.page.locator('.gift-notes').scrollIntoViewIfNeeded();
  await shot(priyaP.page, '09b-gift-notes');
  let seeThanks = 0;
  for (const p of everyone.filter((x) => x !== priyaP)) {
    await p.page.reload();
    await p.page.locator('.gift-feed').getByText(/Priya/).first().waitFor();
    if (await p.page.locator('.thanks-note').count()) {
      seeThanks++;
      await p.page.locator('.thanks-note').scrollIntoViewIfNeeded();
      await shot(p.page, '09c-thanks-received');
    }
  }
  if (seeThanks !== 1) throw new Error(`thank-you note seen by ${seeThanks} people`);
  step('gift note in the feed, thanks reach the Santa only');

  for (const p of everyone.filter((x) => x !== priyaP)) {
    await p.page.reload();
    await p.page.getByRole('button', { name: /i received my gift/i }).click();
    await p.page.getByRole('heading', { name: /you got your gift|who gifted whom/i }).first().waitFor();
  }
  await olive.page.reload();
  await olive.page.getByRole('heading', { name: /who gifted whom/i }).waitFor();
  await olive.page.waitForTimeout(1800);
  await shot(olive.page, '10-completed');
  // Results of the guessing game, and the gift list now names the Santas.
  await sam.page.reload();
  await sam.page.getByRole('heading', { name: /guess your santa: results/i }).waitFor();
  await sam.page.getByText(/1 guess was right|0 of 1 guess was right|of 1 guess/).first().waitFor();
  if ((await sam.page.locator('.feed-list li').count()) !== 4) throw new Error('gift list should have 4 entries');
  if (!(await sam.page.locator('.feed-list li').first().innerText()).includes('gave')) throw new Error('gift list should name Santas after the close');
  await sam.page.locator('.guess-results').scrollIntoViewIfNeeded();
  await shot(sam.page, '10b-guess-results-mobile');
  await sam.page.evaluate(() => localStorage.setItem('ss.theme', 'dark'));
  await sam.page.reload();
  await sam.page.locator('.stepper').waitFor();
  await shot(sam.page, '10c-group-dark-mobile');
  await sam.page.evaluate(() => localStorage.removeItem('ss.theme'));
  step('guess results and named gift list after the close');
  await olive.page.getByRole('radio', { name: '5 out of 5' }).click();
  step('group completed and rated');

  // --- Company page: another group in another country ------------------------
  const priya = members[1];
  await priya.page.goto(`${APP}#/groups/new`);
  await priya.page.getByLabel('Group name').fill('Pune Mince Pies');
  await priya.page.getByLabel('Exchange date').fill(exchange);
  if ((await priya.page.getByLabel('Country').inputValue()) !== 'India') throw new Error('group country should default to India');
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
  // Company stats start folded under one line.
  if (await vera.page.getByText('Active groups').isVisible()) throw new Error('company stats should start folded');
  await vera.page.getByText('Company stats').click();
  await vera.page.getByText('Active groups').waitFor();
  await shot(vera.page, '11f-company-stats');
  // The theme switch in the top bar: device setting → light → dark.
  await vera.page.getByRole('button', { name: /^theme:/i }).click();
  await vera.page.getByRole('button', { name: /^theme: light/i }).click();
  if ((await vera.page.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') throw new Error('theme switch should reach dark');
  await shot(vera.page, '11g-company-dark');
  await vera.page.getByRole('button', { name: /^theme: dark/i }).click();
  step('company stats fold, theme switch');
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

  // --- Leaving after the draw, filling the gap, re-draw, delete -------------
  await tom.page.goto(`${APP}#/groups/new`);
  await tom.page.getByLabel('Group name').fill('Ghent Gift Gang');
  await tom.page.getByLabel('Exchange date').fill(exchange);
  await tom.page.getByRole('radio', { name: /private/i }).check();
  await shot(tom.page, '13b-private-option');
  await tom.page.getByRole('button', { name: /create group/i }).click();
  await tom.page.getByRole('heading', { name: 'Ghent Gift Gang' }).waitFor();
  await tom.page.locator('.group-hero-meta').getByText('Private', { exact: true }).waitFor();
  const ghentInvite = await tom.page.getByLabel('Invite link', { exact: true }).inputValue();
  // Private: not on the Company page for anyone outside it.
  await vera.page.goto(`${APP}#/`);
  await vera.page.getByRole('heading', { name: /secret santa at/i }).waitFor();
  await vera.page.getByRole('button', { name: /all groups|^all$/i }).first().click();
  await vera.page.locator('.gcard-grid').getByText('Pune Mince Pies').first().waitFor();
  if (await vera.page.getByText('Ghent Gift Gang').count()) throw new Error('private group shown on the Company page');
  step('private group hidden from the Company page');
  for (const p of [olive, sam, vera]) {
    await p.page.goto(ghentInvite);
    await p.page.getByRole('button', { name: /join ghent gift gang/i }).click();
    await p.page.getByRole('heading', { name: /^People/ }).waitFor();
  }
  // Members see it on the Company page, marked private.
  await vera.page.goto(`${APP}#/`);
  await vera.page.getByRole('button', { name: /all groups|^all$/i }).first().click();
  await vera.page.locator('.gcard', { hasText: 'Ghent Gift Gang' }).getByText('Private · You’re in').waitFor();
  await shot(vera.page, '13c-private-member-card');
  await vera.page.goto(tom.page.url());
  const ghentUrl = tom.page.url();

  // Preferred Santas: a private pick before the draw.
  await sam.page.goto(ghentUrl);
  const wishCard = sam.page.locator('.wishes-card');
  await wishCard.getByRole('button', { name: /Olive/ }).click();
  await wishCard.getByRole('button', { name: 'Save my picks' }).click();
  await sam.page.getByText(/only you can see this/i).waitFor();
  await wishCard.scrollIntoViewIfNeeded();
  await shot(sam.page, '13d-santa-wishes-mobile');
  await tom.page.reload();
  await tom.page.locator('.wishes-card').waitFor();
  if ((await tom.page.locator('.wish-pick.on').count()) !== 0) throw new Error('someone else\'s picks are visible');
  step('preferred Santa picked, privately');
  await tom.page.reload();
  await tom.page.getByRole('button', { name: /draw names now/i }).click();
  await tom.page.getByRole('dialog').getByRole('button', { name: 'Draw names' }).click();
  await tom.page.getByRole('heading', { name: /you’re gifting|the names are drawn/i }).first().waitFor();
  if (await tom.page.locator('.messages-card .message-link', { hasText: /^Message (?!my)/ }).count()) throw new Error('giftee shown before unwrapping');

  // Chat: Tom messages the person he gifts; they answer "my Secret Santa".
  await tom.page.getByRole('button', { name: /unwrap to see who you are gifting/i }).click();
  await tom.page.getByRole('button', { name: /wishlist →/ }).click();
  const tomGift = (await tom.page.locator('.assignment-name').innerText()).trim();
  await tom.page.locator('.messages-card').getByRole('link', { name: new RegExp(`Message ${tomGift}`) }).click();
  await tom.page.getByRole('heading', { name: tomGift }).waitFor();
  await tom.page.getByLabel('Your message').fill('Hi! Any allergies I should know about?');
  await tom.page.getByRole('button', { name: 'Send' }).click();
  await tom.page.locator('.chat-msg.mine').getByText('Hi! Any allergies I should know about?').waitFor();
  const kid = { Olive: olive, Sam: sam, Vera: vera }[tomGift];
  await kid.page.goto(ghentUrl);
  await kid.page.reload();
  await kid.page.locator('.messages-card .unread-dot').waitFor();
  await kid.page.locator('.messages-card').getByRole('link', { name: /my secret santa/i }).click();
  await kid.page.getByText('Hi! Any allergies I should know about?').waitFor();
  if ((await kid.page.locator('main').innerText()).includes('Tom')) throw new Error('chat reveals the Santa');
  await kid.page.getByLabel('Your message').fill('No allergies. Thanks, Santa!');
  await kid.page.getByRole('button', { name: 'Send' }).click();
  await kid.page.locator('.chat-msg.mine').getByText('No allergies. Thanks, Santa!').waitFor();
  await shot(kid.page, '14a-chat-to-santa');
  await tom.page.getByText('No allergies. Thanks, Santa!').waitFor({ timeout: 20000 });
  await shot(tom.page, '14b-chat-to-giftee');
  await tom.page.goto(ghentUrl);
  step('anonymous chat both ways');

  await vera.page.reload();
  await vera.page.getByRole('button', { name: 'Leave group' }).first().click();
  await vera.page.getByRole('dialog').getByText(/re-run the draw/i).waitFor();
  await vera.page.getByRole('dialog').getByRole('button', { name: 'Leave group' }).click();
  await vera.page.getByRole('heading', { name: /my groups/i }).first().waitFor();
  step('member left after the draw');

  const newbie = await person('Nina', { dept: 'Ops', country: 'Belgium' });
  await signIn(newbie, ghentInvite);
  await newbie.page.getByText(/a spot opened up/i).waitFor();
  await shot(newbie.page, '14-join-during-redraw');
  await newbie.page.getByRole('button', { name: /join ghent gift gang/i }).click();
  await newbie.page.getByRole('heading', { name: /^People/ }).waitFor();
  step('new person joined before the re-draw');

  await tom.page.reload();
  await tom.page.getByRole('heading', { name: 'Fill the gap' }).waitFor();
  await shot(tom.page, '15-redraw-needed');
  await tom.page.getByRole('button', { name: 'Re-run the draw' }).first().click();
  await tom.page.getByRole('dialog').getByRole('button', { name: 'Re-run the draw' }).click();
  await tom.page.getByText(/draw re-run/i).first().waitFor();
  step('re-draw includes the newcomer');

  await tom.page.getByRole('button', { name: 'Delete group' }).click();
  const del = tom.page.getByRole('dialog');
  await del.getByRole('textbox').fill('delete');
  await shot(tom.page, '16-delete-group');
  await del.getByRole('button', { name: 'Delete for everyone' }).click();
  await tom.page.getByText(/“Ghent Gift Gang” deleted/).waitFor();
  await olive.page.goto(`${APP}#/notifications`);
  await olive.page.getByText(/"Ghent Gift Gang" was deleted by its organiser/).waitFor();
  step('group deleted, members told');

  await newbie.page.goto(`${APP}#/profile`);
  await newbie.page.getByRole('button', { name: 'Delete my data' }).click();
  await newbie.page.getByRole('dialog').getByRole('textbox').fill('DELETE');
  await shot(newbie.page, '16b-delete-my-data');
  await newbie.page.getByRole('dialog').getByRole('button', { name: 'Delete everything' }).click();
  await newbie.page.getByText(/your data has been deleted/i).waitFor();
  step('delete my data from the profile');

  // --- Help --------------------------------------------------------------------
  await olive.page.getByRole('link', { name: 'How it works' }).last().click();
  await olive.page.getByRole('heading', { name: 'How it works' }).waitFor();
  await olive.page.locator('summary', { hasText: 'Leaving and re-draws' }).click();
  await olive.page.getByText(/the group takes new people again/i).waitFor();
  await shot(olive.page, '17-help');
  step('help page');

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
