import { getLotteryHosts } from '../api/lottery-hosts-client.js';
import { lotteryClient } from '../api/lottery-client.js';
import { apiBaseUrl, walletClient } from '../api/wallet-client.js';
import { hasRecentSession } from '../api/wallet-session.js';
import { openLoginModal } from '../components/login-modal.js';
import { mountChat } from '../components/chat/chat-panel.js';
import { createIcon } from '../components/icons.js';
import { createDrawMachine } from './draw-machine.js';
import lotteryAudio from './lottery-audio.js';

const POLL_IDLE_MS = 60_000;
const POLL_HOT_MS = 10_000;
const POLL_LIVE_MS = 6_000;
const POLL_ERROR_BASE_MS = 3_000;
const POLL_ERROR_MAX_MS = 30_000;
const FANOUT_SPREAD_MS = 3_000;
const MAIN_COUNT = 4;
const BASKET_LIMIT = 50;
const SORT_BEST_KEY = 'oof-lottery-sort-best';

const $ = (id) => document.getElementById(id);

const jitter = (ms) => Math.round(ms * (0.7 + Math.random() * 0.6));

const spread = (run) => setTimeout(run, Math.random() * FANOUT_SPREAD_MS);

const gil = (value) => `${Number(value).toLocaleString('en-GB')} gil`;

function parseUtc(value) {
  if (!value) return null;
  return new Date(/[Zz]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);
}

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function elWithIcon(tag, className, iconName, text) {
  const node = el(tag, className);
  node.append(createIcon(iconName), ` ${text}`);
  return node;
}

function infotip(label, text) {
  const button = el('button', 'infotip', '?');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.dataset.infotip = text;
  return button;
}

function wireInfotips() {
  const bubble = el('div', 'infotip-bubble hidden');
  bubble.id = 'infotip-bubble';
  bubble.setAttribute('role', 'tooltip');
  document.body.appendChild(bubble);
  let active = null;

  const hide = () => {
    if (!active) return;
    active.removeAttribute('aria-describedby');
    active = null;
    bubble.classList.add('hidden');
  };

  const show = (button) => {
    if (active === button) return;
    hide();
    active = button;
    bubble.textContent = button.dataset.infotip;
    bubble.style.left = '0px';
    bubble.style.top = '-9999px';
    bubble.classList.remove('hidden');
    button.setAttribute('aria-describedby', 'infotip-bubble');
    const anchor = button.getBoundingClientRect();
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - bubble.offsetWidth - margin);
    const centred = anchor.left + anchor.width / 2 - bubble.offsetWidth / 2;
    const above = anchor.top > bubble.offsetHeight + margin * 2;
    bubble.style.left = `${Math.min(Math.max(margin, centred), maxLeft)}px`;
    bubble.style.top = `${above ? anchor.top - bubble.offsetHeight - margin : anchor.bottom + margin}px`;
  };

  const tipFor = (event) => event.target.closest?.('[data-infotip]') || null;

  document.addEventListener('pointerover', (event) => {
    const button = tipFor(event);
    if (button) show(button);
    else if (event.pointerType === 'mouse') hide();
  });
  document.addEventListener('focusin', (event) => {
    const button = tipFor(event);
    if (button) show(button);
    else hide();
  });
  document.addEventListener('click', (event) => {
    const button = tipFor(event);
    if (button) show(button);
    else hide();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
}

function ballChip(number, { bonus = false, hit = false } = {}) {
  return el('span', `ball${bonus ? ' ball--bonus' : ''}${hit ? ' ball--hit' : ''}`, String(number));
}

function ballRow(mains, bonus, drawn = null) {
  const row = el('span', 'ball-row');
  for (const number of mains) {
    row.appendChild(ballChip(number, { hit: drawn ? drawn.mains.includes(number) : false }));
  }
  row.appendChild(el('span', 'ball-plus', '+'));
  row.appendChild(ballChip(bonus, { bonus: true, hit: drawn ? drawn.bonus === bonus : false }));
  return row;
}

const state = {
  current: null,
  signedIn: false,
  available: null,
  pickedMains: new Set(),
  pickedBonus: null,
  basket: [],
  historyPage: 1,
  machine: null,
  pollTimer: null,
  pollFailures: 0,
  refreshInFlight: null,
  refreshEpoch: 0,
  machineDraw: null,
  myCurrent: [],
  myTicketsByDraw: new Map(),
  winnersByDraw: new Map(),
  winnerPopupFor: null,
  winnerPopupDismissed: null,
  winnerPopupTimer: null,
  winnerPopupWaiter: null,
  machineResetTimer: null,
  sortBest: true,
  rebuy: null
};


function renderHeader() {
  const data = state.current;
  $('stat-pot').textContent = gil(data.pot);
  $('stat-tickets').textContent = Number(data.ticket_count).toLocaleString('en-GB');
  $('stat-price').textContent = gil(data.ticket_price);
  for (const node of document.querySelectorAll('[data-price-text]')) {
    node.textContent = Number(data.ticket_price).toLocaleString('en-GB');
  }
  const scheduled = parseUtc(data.scheduled_at);
  const closeAt = parseUtc(data.sales_close_at);
  const minutes = Math.max(1, Math.round((scheduled - closeAt) / 60_000));
  for (const node of document.querySelectorAll('[data-close-text]')) {
    node.textContent = `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  const stalled = state.pollFailures > 0 ? ' · reconnecting…' : '';
  $('header-sub').textContent = `Draw #${data.draw_id} · ${scheduled.toLocaleString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
  })}${stalled}`;
}

function tickCountdown() {
  const data = state.current;
  if (!data) return;
  const target = parseUtc(data.sales_open ? data.sales_close_at : data.scheduled_at);
  const remaining = target - Date.now();
  const node = $('stat-countdown');
  if (!data.sales_open) {
    node.textContent = remaining > 0 ? 'Soon…' : 'Drawing…';
    return;
  }
  if (remaining <= 0) {
    node.textContent = 'Closing…';
    refreshCurrent();
    return;
  }
  const days = Math.floor(remaining / 86_400_000);
  const hours = Math.floor((remaining % 86_400_000) / 3_600_000);
  const mins = Math.floor((remaining % 3_600_000) / 60_000);
  const secs = Math.floor((remaining % 60_000) / 1000);
  node.textContent = days > 0 ? `${days}d ${hours}h ${mins}m` : `${hours}h ${mins}m ${secs}s`;
}


function renderPrizes() {
  const rows = $('prize-rows');
  rows.replaceChildren();
  for (const tier of state.current.prize_tiers) {
    const row = el('tr');
    row.appendChild(el('td', tier.tier === 0 ? 'prize-jackpot' : '', tier.label));
    const amount = el('td', `prize-amount${tier.tier === 0 ? ' prize-jackpot' : ''}`);
    amount.textContent = tier.amount === null ? gil(state.current.pot) : gil(tier.amount);
    if (tier.amount === null) {
      amount.appendChild(infotip(
        'How the jackpot payout is worked out',
        'This is the pool as it stands right now. The fixed prizes below are paid out of it first, so the jackpot winner receives whatever is left.'
      ));
    }
    row.appendChild(amount);
    rows.appendChild(row);
  }
}


function setOverlay(show, content) {
  const overlay = $('machine-overlay');
  overlay.classList.toggle('hidden', !show);
  if (!show) return;
  if (typeof content === 'string') {
    const message = el('p', '', content);
    message.id = 'machine-message';
    overlay.replaceChildren(message);
  } else {
    overlay.replaceChildren(content);
  }
}

function rollingCard(location) {
  const card = el('div', 'rolling-card');
  card.appendChild(el('p', 'rolling-card__title', 'Host is rolling!'));
  const loc = el('div', 'rolling-card__location');
  loc.appendChild(el('span', 'rolling-card__label', 'Location'));
  loc.appendChild(el('span', 'rolling-card__value', location));
  card.appendChild(loc);
  card.appendChild(el('p', 'rolling-card__luck', 'Good luck!'));
  return card;
}

const MACHINE_SOUNDS = {
  tumble: (detail) => lotteryAudio.setTumble(detail.level, detail.count),
  intake: (detail) => lotteryAudio.setIntake(detail.active),
  'ball-in': () => lotteryAudio.ballIn(),
  capture: () => {
    lotteryAudio.setMachineBusy(true);
    lotteryAudio.capture();
  },
  done: () => lotteryAudio.setMachineBusy(false),
  chute: () => lotteryAudio.chute(),
  tray: () => lotteryAudio.tray(),
  park: (detail) => lotteryAudio.lock(detail.slot, detail.bonus),
  gap: () => lotteryAudio.gap()
};

function setAudioPhase(phase) {
  lotteryAudio.setPhase(phase);
}

function playHitSound(ball) {
  if (!state.signedIn || state.myCurrent.length === 0) return;
  const drawn = state.machine.revealedNumbers();
  let best = 0;
  for (const ticket of state.myCurrent) {
    const holds = ball.bonus
      ? ticket.bonus_number === ball.n
      : ticket.main_numbers.includes(ball.n);
    if (!holds) continue;
    const hits = ticket.main_numbers.filter((number) => drawn.mains.includes(number)).length
      + (drawn.bonus === ticket.bonus_number ? 1 : 0);
    best = Math.max(best, hits);
  }
  if (best > 0) lotteryAudio.hit(best);
}

function playResultSting(result) {
  const mine = state.myTicketsByDraw.get(result.draw_id) || [];
  const myPrize = mine.reduce((sum, ticket) => sum + (ticket.prize_amount ?? 0), 0);
  const myJackpot = mine.some((ticket) => ticket.prize_tier === 0 && (ticket.prize_amount ?? 0) > 0);
  if (myJackpot || result.jackpot_winner_count > 0) {
    lotteryAudio.duckMusic(5);
    lotteryAudio.jackpot();
  } else if (myPrize > 0) {
    lotteryAudio.duckMusic(3);
    lotteryAudio.win();
  } else {
    lotteryAudio.duckMusic(2.5);
    lotteryAudio.noWin();
  }
}

function wireAudio() {
  lotteryAudio.init();
  state.machine.onEvent((type, detail) => {
    const handler = MACHINE_SOUNDS[type];
    if (handler) handler(detail);
  });
}

function drawnOrder(result) {
  const order = result.draw_order || [];
  return order.length === result.main_numbers.length ? order : result.main_numbers;
}

function syncMachine(data, settledTransition) {
  const machine = state.machine;
  const previous = data.previous_result;

  if (!data.sales_open) {
    $('replay-button').classList.add('hidden');
    const live = data.live_mains || [];
    const hasLive = live.length > 0 || (data.live_bonus ?? null) !== null;
    setAudioPhase(hasLive ? 'drawing' : 'waiting');
    if (hasLive) {
      if (state.machineDraw !== data.draw_id) {
        machine.reset();
        state.machineDraw = data.draw_id;
      }
      setOverlay(false);
      machine.reveal(live, data.live_bonus);
    } else {
      if (state.machineDraw !== data.draw_id) {
        clearInterval(state.machineResetTimer);
        machine.reset();
        machine.load();
        state.machineDraw = data.draw_id;
      }
      setOverlay(true, data.live_location
        ? rollingCard(data.live_location)
        : 'The draw is starting soon - good luck!');
    }
    return;
  }

  setAudioPhase('idle');
  if (!previous) return;
  if (state.machineDraw !== previous.draw_id) {
    // Page opened mid-selling: idle machine, balls staged in the feed pipes.
    clearInterval(state.machineResetTimer);
    machine.reset();
    state.machineDraw = previous.draw_id;
  } else if (settledTransition) {
    machine.reveal(drawnOrder(previous), previous.bonus_number);
    scheduleMachineReset();
  }
  setOverlay(false);
  $('replay-button').classList.remove('hidden');
}

const RESULT_LINGER_MS = 12_000;

function scheduleMachineReset() {
  clearInterval(state.machineResetTimer);
  let doneAt = null;
  state.machineResetTimer = setInterval(() => {
    if (state.machine.isPlaying()) {
      doneAt = null;
      return;
    }
    if (doneAt === null) {
      doneAt = Date.now();
      return;
    }
    if (Date.now() - doneAt >= RESULT_LINGER_MS) {
      clearInterval(state.machineResetTimer);
      state.machine.reset();
    }
  }, 500);
}


function renderPickers() {
  const mains = $('main-picker');
  mains.replaceChildren();
  for (let number = 1; number <= 15; number += 1) {
    const button = el('button', `pick-ball${state.pickedMains.has(number) ? ' is-picked' : ''}`, String(number));
    button.type = 'button';
    button.addEventListener('click', () => toggleMain(number));
    mains.appendChild(button);
  }
  const bonus = $('bonus-picker');
  bonus.replaceChildren();
  for (let number = 1; number <= 5; number += 1) {
    const button = el('button', `pick-ball${state.pickedBonus === number ? ' is-picked' : ''}`, String(number));
    button.type = 'button';
    button.addEventListener('click', () => {
      state.pickedBonus = state.pickedBonus === number ? null : number;
      lotteryAudio.click();
      renderPickers();
    });
    bonus.appendChild(button);
  }
  syncAddLine();
}

function syncAddLine() {
  const add = $('add-line');
  if (!add) return;
  add.disabled = !(state.pickedMains.size === MAIN_COUNT && state.pickedBonus !== null)
    || basketRoom() <= 0;
}

function toggleMain(number) {
  if (state.pickedMains.has(number)) state.pickedMains.delete(number);
  else if (state.pickedMains.size < MAIN_COUNT) state.pickedMains.add(number);
  lotteryAudio.click();
  renderPickers();
}

function randomLine() {
  const pool = Array.from({ length: 15 }, (_, i) => i + 1);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return {
    main_numbers: pool.slice(0, MAIN_COUNT).sort((a, b) => a - b),
    bonus_number: 1 + Math.floor(Math.random() * 5)
  };
}

function pickForMe() {
  const line = randomLine();
  state.pickedMains = new Set(line.main_numbers);
  state.pickedBonus = line.bonus_number;
  lotteryAudio.shuffle();
  renderPickers();
}

function ticketPrice() {
  return state.current?.ticket_price || 100_000;
}

function affordableTickets() {
  if (typeof state.available !== 'number') return null;
  const price = ticketPrice();
  if (price <= 0) return BASKET_LIMIT;
  return Math.floor(state.available / price);
}

function basketCap() {
  const affordable = affordableTickets();
  if (affordable === null) return BASKET_LIMIT;
  return Math.min(BASKET_LIMIT, Math.max(0, affordable));
}

function basketRoom() {
  return Math.max(0, basketCap() - state.basket.length);
}

function basketFullMessage() {
  const affordable = affordableTickets();
  const price = gil(ticketPrice());
  if (affordable !== null && affordable <= state.basket.length) {
    if (affordable <= 0) return `Not enough gil - each ticket costs ${price}.`;
    return `That's all your balance covers (${affordable} ticket${affordable === 1 ? '' : 's'} at ${price} each).`;
  }
  return `Basket is full (${BASKET_LIMIT} tickets max per purchase).`;
}

function enforceBasketCap() {
  const cap = basketCap();
  if (state.basket.length <= cap) return false;
  state.basket.length = cap;
  return true;
}

function luckyCountValue() {
  const raw = Number.parseInt($('lucky-count').value, 10);
  return Number.isFinite(raw) ? raw : 1;
}

function syncLuckyBatch() {
  const input = $('lucky-count');
  const room = basketRoom();
  const max = Math.max(1, room);
  const value = Math.min(Math.max(1, luckyCountValue()), max);
  input.max = String(max);
  input.value = String(value);
  $('lucky-minus').disabled = value <= 1;
  $('lucky-plus').disabled = value >= max || room === 0;
  $('lucky-batch').disabled = room === 0;
  $('lucky-batch').textContent = value === 1 ? 'Add 1 to basket' : `Add ${value} to basket`;
  const hint = $('lucky-afford-hint');
  if (!hint) return;
  const affordable = affordableTickets();
  if (affordable === null) {
    hint.textContent = '';
    return;
  }
  if (affordable <= 0) hint.textContent = `Need ${gil(ticketPrice())} per ticket`;
  else if (affordable < BASKET_LIMIT) hint.textContent = `Your balance covers ${affordable} ticket${affordable === 1 ? '' : 's'}`;
  else hint.textContent = `Up to ${BASKET_LIMIT} tickets per purchase`;
}

function stepLuckyCount(delta) {
  const before = luckyCountValue();
  $('lucky-count').value = String(before + delta);
  syncLuckyBatch();
  if (luckyCountValue() !== before) lotteryAudio.click();
}

function addLuckyDips() {
  syncLuckyBatch();
  const count = Math.min(luckyCountValue(), basketRoom());
  if (count <= 0) {
    setBuyStatus(basketFullMessage(), 'error');
    return;
  }
  for (let i = 0; i < count; i += 1) state.basket.push(randomLine());
  lotteryAudio.shuffle();
  renderBasket();
}

function addLine() {
  if (state.pickedMains.size !== MAIN_COUNT || state.pickedBonus === null) return;
  if (basketRoom() <= 0) {
    setBuyStatus(basketFullMessage(), 'error');
    return;
  }
  state.basket.push({
    main_numbers: [...state.pickedMains].sort((a, b) => a - b),
    bonus_number: state.pickedBonus
  });
  state.pickedMains = new Set();
  state.pickedBonus = null;
  lotteryAudio.click();
  renderPickers();
  renderBasket();
}

function basketItem(line, onRemove) {
  const item = el('li');
  item.appendChild(ballRow(line.main_numbers, line.bonus_number));
  const remove = el('button', 'basket-remove');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Remove ticket');
  remove.appendChild(createIcon('close'));
  remove.addEventListener('click', onRemove);
  item.appendChild(remove);
  return item;
}

function basketTotalText(count) {
  const total = count * (state.current?.ticket_price ?? 0);
  return `Total: ${gil(total)} (${count} ticket${count === 1 ? '' : 's'})`;
}

function renderBasket() {
  const wrap = $('basket-wrap');
  const list = $('basket');
  list.replaceChildren();
  wrap.classList.toggle('hidden', state.basket.length === 0);
  state.basket.forEach((line, index) => {
    list.appendChild(basketItem(line, () => {
      state.basket.splice(index, 1);
      renderBasket();
    }));
  });
  $('basket-total-label').textContent = basketTotalText(state.basket.length);
  syncLuckyBatch();
  syncAddLine();
}

function setBuyStatus(message, kind = '', id = 'buy-status') {
  const node = $(id);
  node.textContent = message;
  node.className = `buy-status${kind ? ` is-${kind}` : ''}`;
}

function showPurchaseToast(tickets) {
  const existing = document.querySelector('.lotto-toast');
  if (existing) existing.remove();
  const toast = el('div', 'lotto-toast');
  const head = el('div', 'lotto-toast__head');
  head.appendChild(elWithIcon('span', 'lotto-toast__title', 'ticket',
    `${tickets.length} ticket${tickets.length === 1 ? '' : 's'} bought - good luck!`));
  const dismiss = el('button', 'modal__close');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Dismiss');
  dismiss.appendChild(createIcon('close'));
  dismiss.addEventListener('click', () => toast.remove());
  head.appendChild(dismiss);
  toast.appendChild(head);
  const lines = el('div', 'lotto-toast__lines');
  for (const ticket of tickets.slice(0, 6)) {
    lines.appendChild(ballRow(ticket.main_numbers, ticket.bonus_number));
  }
  if (tickets.length > 6) {
    lines.appendChild(el('p', 'lotto-toast__more', `…and ${tickets.length - 6} more in My Tickets`));
  }
  toast.appendChild(lines);
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 8000);
}

function completePurchase(data) {
  const count = data.tickets.length;
  const spent = count * ticketPrice();
  const available = asGil(data.available)
    ?? (typeof state.available === 'number' ? Math.max(0, state.available - spent) : null);
  const balance = asGil(data.balance) ?? available;
  if (available != null || balance != null) {
    announceWallet({ available, balance });
  }
  lotteryAudio.purchase();
  showPurchaseToast(data.tickets);
  state.current.pot = data.pot;
  state.current.ticket_count += count;
  renderHeader();
  renderPrizes();
  loadMyTickets();
}

async function buyBasket() {
  if (state.basket.length === 0) return;
  const button = $('buy-button');
  button.disabled = true;
  setBuyStatus('Buying tickets…');
  const result = await lotteryClient.buyTickets(state.basket);
  button.disabled = false;
  if (!result.ok) {
    if (result.status === 401) {
      setSignedIn(false);
      setBuyStatus('Please sign in again.', 'error');
      return;
    }
    setBuyStatus(result.error, 'error');
    return;
  }
  state.basket = [];
  completePurchase(result.data);
  setBuyStatus('');
  renderBasket();
  renderPickers();
}

function renderBuyPanel() {
  const open = state.current?.sales_open ?? false;
  $('buy-closed').classList.toggle('hidden', open);
  $('buy-signin').classList.toggle('hidden', state.signedIn);
  $('buy-form').classList.toggle('hidden', !open || !state.signedIn);
  $('buy-hint').textContent = open ? '' : 'Sales closed';
}

function setWallet(wallet) {
  const signedIn = Boolean(wallet);
  if (signedIn && typeof wallet === 'object') {
    const raw = asGil(wallet.available) ?? asGil(wallet.balance);
    if (raw != null) state.available = raw;
  } else if (!signedIn) {
    state.available = null;
  }
  if (state.signedIn !== signedIn) {
    state.signedIn = signedIn;
    renderBuyPanel();
    $('my-tickets-panel').classList.toggle('hidden', !signedIn);
    if (signedIn) loadMyTickets();
  }
  if (enforceBasketCap()) {
    setBuyStatus(basketFullMessage(), 'error');
    renderBasket();
  } else {
    syncLuckyBatch();
  }
  syncAddLine();
  syncRebuy();
}

function asGil(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function announceWallet(partial) {
  window.dispatchEvent(new CustomEvent('oof-wallet-changed', { detail: partial }));
}

async function refreshWallet() {
  if (!state.signedIn) return;
  const wallet = await walletClient.getWallet();
  if (wallet.ok) announceWallet(wallet.data);
}

function setSignedIn(signedIn) {
  if (!signedIn) setWallet(null);
}


function livePrizeValue(mainsHit, bonusHit) {
  if (mainsHit >= 4 && bonusHit) {
    const pot = state.current?.pot;
    return typeof pot === 'number' ? pot + 1 : Number.MAX_SAFE_INTEGER;
  }
  const tier = mainsHit >= 4 ? 1
    : mainsHit === 3 && bonusHit ? 2
    : mainsHit === 3 ? 3
    : mainsHit === 2 && bonusHit ? 4
    : null;
  if (tier === null) return 0;
  const row = state.current?.prize_tiers?.find((item) => item.tier === tier);
  return typeof row?.amount === 'number' ? row.amount : 0;
}

function ticketPotential(ticket, drawn) {
  const mainsHit = drawn
    ? ticket.main_numbers.filter((number) => drawn.mains.includes(number)).length
    : 0;
  const bonusHit = drawn && drawn.bonus === ticket.bonus_number ? 1 : 0;
  const value = (ticket.prize_amount ?? 0) > 0
    ? ticket.prize_amount
    : livePrizeValue(mainsHit, bonusHit);
  return { hits: mainsHit + bonusHit, value, mainsHit, bonusHit };
}

function sortedTickets(tickets, drawn) {
  return [...tickets].sort((left, right) => {
    const a = ticketPotential(left, drawn);
    const b = ticketPotential(right, drawn);
    return (b.hits - a.hits) || (b.value - a.value) || (b.mainsHit - a.mainsHit) || (b.bonusHit - a.bonusHit);
  });
}

function ticketsForDisplay(tickets, drawn) {
  return state.sortBest ? sortedTickets(tickets, drawn) : tickets;
}

function readSortBest() {
  try {
    const stored = localStorage.getItem(SORT_BEST_KEY);
    if (stored === null) return true;
    return stored === '1';
  } catch {
    return true;
  }
}

function setSortBest(sortBest) {
  state.sortBest = Boolean(sortBest);
  try {
    localStorage.setItem(SORT_BEST_KEY, state.sortBest ? '1' : '0');
  } catch {}
  $('sort-best').classList.toggle('is-active', state.sortBest);
  $('sort-bought').classList.toggle('is-active', !state.sortBest);
  $('sort-best').setAttribute('aria-pressed', String(state.sortBest));
  $('sort-bought').setAttribute('aria-pressed', String(!state.sortBest));
  if (state.signedIn) renderMyCurrent();
}

function ticketItem(ticket, drawn) {
  const item = el('li');
  if ((ticket.prize_amount ?? 0) > 0) item.classList.add('is-winner');
  item.appendChild(ballRow(ticket.main_numbers, ticket.bonus_number, drawn));
  const result = el('span', 'ticket-result');
  if (ticket.prize_tier === null) {
    if (!drawn) return item;
    const hits = ticket.main_numbers.filter((n) => drawn.mains.includes(n)).length
      + (drawn.bonus === ticket.bonus_number ? 1 : 0);
    result.textContent = hits > 0 ? `${hits} ball${hits === 1 ? '' : 's'} hit!` : 'No hits yet';
    if (hits > 0) result.classList.add('is-hitting');
  } else if ((ticket.prize_amount ?? 0) > 0) {
    const labels = { 0: 'JACKPOT!', 1: 'Match 4', 2: 'Match 3 + Bonus', 3: 'Match 3', 4: 'Match 2 + Bonus' };
    result.appendChild(el('span', '', labels[ticket.prize_tier] || 'Winner'));
    result.appendChild(el('span', 'win-amount', gil(ticket.prize_amount)));
  } else {
    result.textContent = 'No win';
  }
  item.appendChild(result);
  return item;
}

// Matched-number highlights follow the machine animation, not the raw live
// payload: a ball only counts as drawn once it has parked on the tray.
function currentDrawnInfo() {
  const data = state.current;
  if (!data || data.sales_open) return null;
  const revealed = state.machine.revealedNumbers();
  if (revealed.mains.length === 0 && revealed.bonus === null) return null;
  return revealed;
}

function renderMyCurrent() {
  const currentList = $('my-current');
  currentList.replaceChildren();
  if (state.myCurrent.length === 0) {
    currentList.appendChild(el('li', 'ticket-empty', 'No tickets for this draw yet.'));
    return;
  }
  const drawn = currentDrawnInfo();
  for (const ticket of ticketsForDisplay(state.myCurrent, drawn)) {
    currentList.appendChild(ticketItem(ticket, drawn));
  }
}

async function loadMyTickets() {
  const result = await lotteryClient.getMyTickets();
  if (!result.ok) {
    if (result.status === 401) setSignedIn(false);
    return;
  }
  state.myCurrent = result.data.current;
  renderMyCurrent();
  $('my-tickets-hint').textContent = String(result.data.current.length);
  state.myTicketsByDraw = new Map();
  for (const ticket of result.data.past) {
    const bucket = state.myTicketsByDraw.get(ticket.draw_id) || [];
    bucket.push(ticket);
    state.myTicketsByDraw.set(ticket.draw_id, bucket);
  }
  syncRebuy();
}


function lineKey(line) {
  return `${[...line.main_numbers].sort((a, b) => a - b).join('-')}+${line.bonus_number}`;
}

function rebuyDrawId() {
  const drawIds = [...state.myTicketsByDraw.keys()];
  return drawIds.length > 0 ? Math.max(...drawIds) : null;
}

function rebuySplit(drawId) {
  const held = new Map();
  for (const ticket of state.myCurrent) {
    const key = lineKey(ticket);
    held.set(key, (held.get(key) || 0) + 1);
  }
  const lines = [];
  const entered = [];
  for (const ticket of state.myTicketsByDraw.get(drawId) || []) {
    const key = lineKey(ticket);
    const line = { main_numbers: ticket.main_numbers, bonus_number: ticket.bonus_number };
    if ((held.get(key) || 0) > 0) {
      held.set(key, held.get(key) - 1);
      entered.push(line);
    } else {
      lines.push(line);
    }
  }
  return { lines, entered };
}

function syncRebuy() {
  const drawId = rebuyDrawId();
  const offer = state.signedIn && (state.current?.sales_open ?? false) && drawId !== null
    && rebuySplit(drawId).lines.length > 0;
  $('open-rebuy').classList.toggle('hidden', !offer);
  if (state.rebuy) syncRebuyStatus();
}

async function openRebuy() {
  const button = $('open-rebuy');
  button.disabled = true;
  await loadMyTickets();
  button.disabled = false;
  const drawId = rebuyDrawId();
  if (!state.signedIn || drawId === null) return;
  const { lines, entered } = rebuySplit(drawId);
  state.rebuy = {
    drawId,
    ticketCount: lines.length + entered.length,
    lines: lines.slice(0, BASKET_LIMIT),
    entered,
    overflow: Math.max(0, lines.length - BASKET_LIMIT),
    busy: false,
    error: ''
  };
  renderRebuy();
  openModal('rebuy-modal');
}

function rebuyStatus(rebuy) {
  if (rebuy.busy) return { message: 'Buying tickets…', kind: '', blocked: true };
  if (!state.signedIn) return { message: 'Please sign in again.', kind: 'error', blocked: true };
  if (!state.current?.sales_open) {
    return { message: 'Ticket sales are closed for this draw.', kind: 'error', blocked: true };
  }
  const affordable = affordableTickets();
  if (affordable !== null && affordable < rebuy.lines.length) {
    const message = affordable <= 0
      ? `Not enough gil - each ticket costs ${gil(ticketPrice())}.`
      : `Your balance covers ${affordable} ticket${affordable === 1 ? '' : 's'} - remove some to continue.`;
    return { message, kind: 'error', blocked: true };
  }
  if (rebuy.error) return { message: rebuy.error, kind: 'error', blocked: false };
  const message = typeof state.available === 'number' ? `Available balance: ${gil(state.available)}` : '';
  return { message, kind: '', blocked: false };
}

function renderRebuy() {
  const rebuy = state.rebuy;
  let intro = `Your ${rebuy.ticketCount} ticket${rebuy.ticketCount === 1 ? '' : 's'} from draw #${rebuy.drawId}. Buy the same numbers again for draw #${state.current.draw_id}.`;
  if (rebuy.entered.length > 0) intro += ' Tickets already in this draw are marked and will not be bought twice.';
  if (rebuy.overflow > 0) intro += ` Up to ${BASKET_LIMIT} tickets per purchase - rebuy again afterwards for the other ${rebuy.overflow}.`;
  $('rebuy-intro').textContent = intro;
  const list = $('rebuy-list');
  list.replaceChildren();
  rebuy.lines.forEach((line, index) => {
    list.appendChild(basketItem(line, () => {
      rebuy.lines.splice(index, 1);
      rebuy.error = '';
      renderRebuy();
    }));
  });
  for (const line of rebuy.entered) {
    const item = el('li', 'is-entered');
    item.appendChild(ballRow(line.main_numbers, line.bonus_number));
    item.appendChild(el('span', 'ticket-result', 'Already entered'));
    list.appendChild(item);
  }
  if (list.children.length === 0) list.appendChild(el('li', 'ticket-empty', 'No tickets left to rebuy.'));
  $('rebuy-total-label').textContent = basketTotalText(rebuy.lines.length);
  syncRebuyStatus();
}

function syncRebuyStatus() {
  const rebuy = state.rebuy;
  const status = rebuyStatus(rebuy);
  setBuyStatus(status.message, status.kind, 'rebuy-status');
  $('rebuy-buy').disabled = status.blocked || rebuy.lines.length === 0;
}

async function buyRebuy() {
  const rebuy = state.rebuy;
  if (!rebuy || rebuy.busy || rebuy.lines.length === 0) return;
  rebuy.busy = true;
  rebuy.error = '';
  syncRebuyStatus();
  const result = await lotteryClient.buyTickets(rebuy.lines);
  rebuy.busy = false;
  if (!result.ok) {
    if (result.status === 401) setSignedIn(false);
    else rebuy.error = result.error;
    if (state.rebuy === rebuy) syncRebuyStatus();
    return;
  }
  if (state.rebuy === rebuy) closeModals();
  completePurchase(result.data);
}


function statCell(row, maxCount, { bonus = false, overdueThreshold = null } = {}) {
  const cell = el('div', `stat-cell${bonus ? ' stat-cell--bonus' : ''}`);
  const overdue = overdueThreshold !== null && row.draws_since_seen >= overdueThreshold && row.times_drawn > 0;
  if (overdue) cell.classList.add('stat-cell--overdue');
  cell.appendChild(ballChip(row.number, { bonus }));
  const bar = el('div', 'stat-cell__bar');
  const fill = el('div', 'stat-cell__fill');
  fill.style.width = maxCount > 0 ? `${Math.round((row.times_drawn / maxCount) * 100)}%` : '0%';
  bar.appendChild(fill);
  cell.appendChild(bar);
  cell.appendChild(el('span', 'stat-cell__count', `${row.times_drawn}×`));
  cell.title = bonus
    ? `Drawn ${row.times_drawn} time(s)`
    : `Drawn ${row.times_drawn} time(s) · ${row.draws_since_seen} draw(s) since last seen`;
  return cell;
}

function renderStats(stats) {
  $('stats-hint').textContent = `${stats.total_draws} draw${stats.total_draws === 1 ? '' : 's'} so far`;
  const empty = stats.total_draws === 0;
  $('stats-empty').classList.toggle('hidden', !empty);
  const highlights = $('stats-highlights');
  highlights.replaceChildren();
  if (!empty) {
    const sorted = [...stats.main_numbers].sort((a, b) => b.times_drawn - a.times_drawn);
    const hot = sorted[0];
    const cold = sorted[sorted.length - 1];
    const overdue = [...stats.main_numbers].sort((a, b) => b.draws_since_seen - a.draws_since_seen)[0];
    const chip = (iconName, label, row, bonus = false) => {
      const node = el('span', 'stat-chip');
      node.appendChild(elWithIcon('span', '', iconName, label));
      node.appendChild(ballChip(row.number, { bonus }));
      return node;
    };
    highlights.appendChild(chip('flame', 'Hot', hot));
    highlights.appendChild(chip('snowflake', 'Cold', cold));
    highlights.appendChild(chip('hourglass', 'Overdue', overdue));
  }
  const maxMain = Math.max(1, ...stats.main_numbers.map((row) => row.times_drawn));
  const maxBonus = Math.max(1, ...stats.bonus_numbers.map((row) => row.times_drawn));
  const mains = $('stats-mains');
  mains.replaceChildren();
  for (const row of stats.main_numbers) {
    mains.appendChild(statCell(row, maxMain, { overdueThreshold: Math.max(4, stats.total_draws / 3) }));
  }
  const bonus = $('stats-bonus');
  bonus.replaceChildren();
  for (const row of stats.bonus_numbers) bonus.appendChild(statCell(row, maxBonus, { bonus: true }));
}


function winnersTable(winners) {
  const wrap = el('div', 'table-wrap table-wrap--flush');
  const table = el('table', 'prize-table winners-table');
  const head = el('thead');
  const headRow = el('tr');
  for (const label of ['Player', 'Match', 'Prize']) headRow.appendChild(el('th', '', label));
  head.appendChild(headRow);
  table.appendChild(head);
  const tbody = el('tbody');
  for (const winner of winners) {
    const row = el('tr');
    const who = el('td');
    who.appendChild(el('span', 'winner-name', winner.player_name));
    who.appendChild(el('span', 'winner-world', winner.player_world));
    row.appendChild(who);
    row.appendChild(el('td', winner.prize_tier === 0 ? 'prize-jackpot' : '', winner.tier_label));
    row.appendChild(el('td', `prize-amount${winner.prize_tier === 0 ? ' prize-jackpot' : ''}`, gil(winner.prize_amount)));
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function renderWinnersInto(container, drawId) {
  const holder = el('div');
  container.appendChild(holder);
  const render = (winners) => {
    holder.replaceChildren();
    if (winners.length === 0) return;
    holder.appendChild(el('p', 'picker-caption', `Winners (${winners.length})`));
    holder.appendChild(winnersTable(winners));
  };
  const cached = state.winnersByDraw.get(drawId);
  if (cached) {
    render(cached);
    return;
  }
  holder.appendChild(el('p', 'history-detail history-detail--muted', 'Loading winners…'));
  lotteryClient.getWinners(drawId).then((result) => {
    if (!result.ok) {
      holder.replaceChildren(el('p', 'history-detail history-detail--muted', 'Could not load the winners.'));
      return;
    }
    state.winnersByDraw.set(drawId, result.data.winners);
    render(result.data.winners);
  });
}

function poolLine(result) {
  const pool = gil(result.pool_before ?? 0);
  const fixed = Number(result.fixed_prizes_paid || 0);
  if (result.jackpot_winner_count > 0) {
    return fixed > 0
      ? `From a jackpot pool of ${pool}, with ${gil(fixed)} paid out in fixed prizes first.`
      : `From a jackpot pool of ${pool}, with no fixed prizes to pay out first.`;
  }
  return fixed > 0
    ? `Jackpot pool of ${pool}, less ${gil(fixed)} in fixed prizes. The rest rolls over to next week.`
    : `Jackpot pool of ${pool} rolls over to next week.`;
}

function historyDetails(draw) {
  const body = el('div', 'history-item__body');
  const drawn = { mains: draw.main_numbers, bonus: draw.bonus_number };

  const totalWinners = Object.values(draw.winners_by_tier).reduce((sum, count) => sum + count, 0);
  if (draw.jackpot_winner_count > 0) {
    body.appendChild(elWithIcon('p', 'history-detail is-jackpot', 'money-bag', `Jackpot won - ${gil(draw.jackpot_paid)} paid out!`));
  }
  body.appendChild(el('p', 'history-detail history-detail--muted', poolLine(draw)));
  if (totalWinners === 0) {
    body.appendChild(el('p', 'history-detail', 'No winning tickets this draw.'));
  } else {
    renderWinnersInto(body, draw.draw_id);
  }

  const mine = state.myTicketsByDraw.get(draw.draw_id) || [];
  if (!state.signedIn) {
    body.appendChild(el('p', 'history-detail history-detail--muted', 'Sign in to see your tickets for this draw.'));
  } else if (mine.length === 0) {
    body.appendChild(el('p', 'history-detail history-detail--muted', 'You had no tickets in this draw.'));
  } else {
    body.appendChild(el('p', 'picker-caption', `Your tickets (${mine.length})`));
    const mineList = el('ul', 'ticket-list');
    for (const ticket of ticketsForDisplay(mine, drawn)) mineList.appendChild(ticketItem(ticket, drawn));
    body.appendChild(mineList);
  }
  return body;
}

function jackpotWonMarker() {
  const marker = el('span', 'is-jackpot');
  marker.setAttribute('role', 'img');
  marker.setAttribute('aria-label', 'Jackpot won');
  marker.appendChild(createIcon('money-bag'));
  return marker;
}

function renderHistory(draws, append) {
  const list = $('history-list');
  if (!append) list.replaceChildren();
  if (draws.length === 0 && !append) {
    list.appendChild(el('li', 'history-empty', 'No draws yet - be part of the very first one!'));
    return;
  }
  for (const draw of draws) {
    const item = el('li', 'history-item');
    const head = el('button', 'history-item__head');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    const date = parseUtc(draw.drawn_at || draw.scheduled_at);
    head.appendChild(el('span', 'history-date', date.toLocaleDateString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric'
    })));
    head.appendChild(ballRow(draw.main_numbers, draw.bonus_number));
    const meta = el('span', 'history-meta');
    const mine = state.myTicketsByDraw.get(draw.draw_id) || [];
    if (draw.jackpot_winner_count > 0) meta.append(jackpotWonMarker(), ' ');
    meta.appendChild(el('span', '', mine.length > 0 ? `${mine.length} of your tickets` : `${draw.ticket_count} tickets`));
    head.appendChild(meta);
    head.appendChild(createIcon('chevron-down', 'history-chevron'));
    item.appendChild(head);

    let body = null;
    head.addEventListener('click', () => {
      const expanded = item.classList.toggle('is-open');
      head.setAttribute('aria-expanded', String(expanded));
      if (expanded && body === null) {
        body = historyDetails(draw);
        item.appendChild(body);
      }
    });
    list.appendChild(item);
  }
}

async function loadHistory(append = false) {
  const result = await lotteryClient.getHistory(state.historyPage);
  if (!result.ok) return;
  renderHistory(result.data.draws, append);
  $('history-more').classList.toggle('hidden', !result.data.has_more);
}


const DISCORD_INVITE = 'https://discord.gg/vM6ff4h5Ym';

function hostName(characterName) {
  const words = String(characterName || '').trim().split(/\s+/);
  return words.length > 2 ? words.slice(0, -1).join(' ') : words.join(' ');
}

function locationParts(location) {
  const parts = String(location || '').split('•').map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? parts.slice(1) : parts;
}

function lifestreamCommand(location) {
  const parts = locationParts(location).filter((part) => !/^[xy]\s*:/i.test(part));
  return parts.length > 0 ? `/li ${parts.join(' ')}` : '';
}

function hostAvatar(host) {
  const source = host.profile_image_url || host.image_url;
  if (!source) return null;
  const image = el('img', 'host-card__avatar');
  image.src = source;
  image.alt = '';
  image.loading = 'lazy';
  image.addEventListener('error', () => image.remove());
  return image;
}

function hostCopyButton(command) {
  const button = el('button', 'howto-btn btn-sm host-card__copy', 'Copy Lifestream');
  button.type = 'button';
  button.title = command;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(command);
      button.textContent = 'Copied!';
    } catch {
      button.textContent = 'Copy failed';
    }
    setTimeout(() => {
      button.textContent = 'Copy Lifestream';
    }, 1600);
  });
  return button;
}

function hostCard(host) {
  const item = el('li', 'host-card');
  const avatar = hostAvatar(host);
  if (avatar) item.appendChild(avatar);

  const body = el('div', 'host-card__body');
  body.appendChild(el('span', 'host-card__name', hostName(host.character_name)));

  if (host.venue_name && host.venue_name.toLowerCase() !== 'no venue') {
    const meta = el('div', 'host-card__meta');
    meta.appendChild(el('span', 'host-card__venue', host.venue_name));
    body.appendChild(meta);
  }
  const address = locationParts(host.location).join(' • ');
  body.appendChild(el('span', 'host-card__location', address || 'Location not shared'));
  item.appendChild(body);

  const command = lifestreamCommand(host.location);
  if (command) item.appendChild(hostCopyButton(command));
  return item;
}

function hostsNote(text) {
  return el('li', 'hosts-empty', text);
}

function hostsEmpty() {
  const item = el('li', 'hosts-empty');
  item.appendChild(el('strong', '', 'No hosts are in game right now'));
  const line = el('span');
  line.append('You can still buy tickets above with your OOF account balance, or ask in the ');
  const link = el('a', 'link-button', 'OOF Games Discord');
  link.href = DISCORD_INVITE;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  line.append(link, ' to find out when a host will be around.');
  item.appendChild(line);
  return item;
}

function renderHostsCount(result) {
  const badge = $('hosts-count');
  badge.classList.toggle('hidden', !result || !result.ok);
  if (!result || !result.ok) return;
  const count = result.hosts.length;
  badge.textContent = String(count);
  badge.classList.toggle('is-live', count > 0);
  $('open-hosts').setAttribute(
    'aria-label',
    count === 1 ? '1 host in game now' : `${count} hosts in game now`
  );
}

function renderHosts(result) {
  renderHostsCount(result);
  const list = $('hosts-list');
  if (!result) {
    list.replaceChildren(hostsNote('Looking for hosts…'));
    return;
  }
  if (!result.ok) {
    list.replaceChildren(hostsNote('Could not load the host list. Please try again in a moment.'));
    return;
  }
  if (result.hosts.length === 0) {
    list.replaceChildren(hostsEmpty());
    return;
  }
  list.replaceChildren(...result.hosts.map(hostCard));
}


function openModal(id) {
  $(id).classList.remove('hidden');
  document.addEventListener('keydown', onModalKeydown);
}

function closeModals() {
  $('howto-modal').classList.add('hidden');
  $('history-modal').classList.add('hidden');
  $('hosts-modal').classList.add('hidden');
  $('rebuy-modal').classList.add('hidden');
  state.rebuy = null;
  document.removeEventListener('keydown', onModalKeydown);
}

function onModalKeydown(event) {
  if (event.key === 'Escape') closeModals();
}


const WINNER_POPUP_MINUTES = 15;

function dismissWinnerOverlay() {
  state.winnerPopupDismissed = state.winnerPopupFor;
  $('winner-overlay').classList.add('hidden');
}

function maybeShowWinnerPopup() {
  const previous = state.current?.previous_result;
  if (!previous || !state.current.sales_open) return;
  const drawnAt = parseUtc(previous.drawn_at || previous.scheduled_at);
  const expiresAtMs = drawnAt.getTime() + WINNER_POPUP_MINUTES * 60_000;
  if (Date.now() >= expiresAtMs) return;
  if (state.winnerPopupFor === previous.draw_id || state.winnerPopupDismissed === previous.draw_id) return;
  state.winnerPopupFor = previous.draw_id;
  clearInterval(state.winnerPopupWaiter);
  state.winnerPopupWaiter = setInterval(() => {
    if (state.machine.isPlaying()) return;
    clearInterval(state.winnerPopupWaiter);
    showWinnerPopup(previous, expiresAtMs);
  }, 500);
}

async function showWinnerPopup(result, expiresAtMs) {
  const balls = $('winner-balls');
  balls.replaceChildren();
  for (const number of result.main_numbers) balls.appendChild(ballChip(number));
  balls.appendChild(el('span', 'ball-plus', '+'));
  balls.appendChild(ballChip(result.bonus_number, { bonus: true }));

  const content = $('winner-content');
  content.replaceChildren(el('p', 'history-detail history-detail--muted', 'Loading the winners…'));
  $('winner-overlay').classList.remove('hidden');
  playResultSting(result);
  clearTimeout(state.winnerPopupTimer);
  state.winnerPopupTimer = setTimeout(() => {
    $('winner-overlay').classList.add('hidden');
  }, Math.max(1000, expiresAtMs - Date.now()));

  await new Promise((resolve) => spread(resolve));
  if (state.winnerPopupFor !== result.draw_id) return;
  const response = await lotteryClient.getWinners(result.draw_id);
  if (state.winnerPopupFor !== result.draw_id) return;
  content.replaceChildren();
  if (result.jackpot_winner_count > 0) {
    content.appendChild(elWithIcon('p', 'winner-banner winner-banner--won', 'money-bag',
      `JACKPOT WON - ${gil(result.jackpot_paid)} paid out!`));
  } else {
    content.appendChild(el('p', 'winner-banner',
      'Nobody hit the jackpot - it rolls over and keeps growing!'));
  }
  content.appendChild(el('p', 'winner-banner winner-banner--pool', poolLine(result)));
  if (state.current?.sales_open) {
    const nextAt = parseUtc(state.current.scheduled_at).toLocaleString('en-GB', {
      weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
    });
    content.appendChild(elWithIcon('p', 'winner-banner winner-banner--next', 'ticket',
      `Ticket sales are now open - next draw ${nextAt}!`));
  }
  if (!response.ok) {
    content.appendChild(el('p', 'history-detail history-detail--muted', 'Could not load the winners.'));
    return;
  }
  const winners = response.data.winners;
  state.winnersByDraw.set(result.draw_id, winners);
  if (winners.length === 0) {
    content.appendChild(el('p', 'history-detail', 'No winning tickets this week - better luck next draw!'));
    return;
  }
  const drawn = { mains: result.main_numbers, bonus: result.bonus_number };
  const list = el('ul', 'winner-list');
  for (const winner of winners) {
    const item = el('li', winner.prize_tier === 0 ? 'is-jackpot-row' : '');
    const who = el('div', 'winner-list__who');
    who.appendChild(el('span', 'winner-name', winner.player_name));
    who.appendChild(el('span', 'winner-world', winner.player_world));
    item.appendChild(who);
    item.appendChild(ballRow(winner.main_numbers, winner.bonus_number, drawn));
    const prize = el('div', 'winner-list__prize');
    prize.appendChild(el('span', 'winner-list__tier', winner.tier_label));
    prize.appendChild(el('span', 'win-amount', gil(winner.prize_amount)));
    item.appendChild(prize);
    list.appendChild(item);
  }
  content.appendChild(list);
}


function applyCurrent(data) {
  const isFirstLoad = state.current === null;
  const hadResultId = state.current?.previous_result?.draw_id ?? null;
  state.current = data;
  renderHeader();
  renderPrizes();
  renderBuyPanel();
  syncLuckyBatch();
  syncAddLine();
  syncRebuy();
  const newResultId = data.previous_result?.draw_id ?? null;
  const settledTransition = !isFirstLoad && newResultId !== null && newResultId !== hadResultId;
  syncMachine(data, settledTransition);
  if (state.signedIn) renderMyCurrent();
  if (settledTransition) {
    state.historyPage = 1;
    state.winnersByDraw.delete(newResultId);
    spread(() => loadHistory());
    spread(() => lotteryClient.getStats().then((stats) => stats.ok && renderStats(stats.data)));
    if (state.signedIn) {
      spread(() => loadMyTickets());
      spread(() => refreshWallet());
    }
  }
  maybeShowWinnerPopup();
}

function applyPushedCurrent(data) {
  state.pollFailures = 0;
  state.refreshEpoch += 1;
  applyCurrent(data);
  schedulePoll();
}

function refreshCurrent() {
  if (state.refreshInFlight) return state.refreshInFlight;
  const epoch = state.refreshEpoch;
  state.refreshInFlight = (async () => {
    try {
      const result = await lotteryClient.getCurrent();
      if (epoch !== state.refreshEpoch) return;
      if (!result.ok) {
        state.pollFailures += 1;
        if (state.current) renderHeader();
        return;
      }
      state.pollFailures = 0;
      applyCurrent(result.data);
    } finally {
      state.refreshInFlight = null;
      schedulePoll();
    }
  })();
  return state.refreshInFlight;
}

function schedulePoll() {
  clearTimeout(state.pollTimer);
  if (state.pollFailures > 0) {
    const backoff = POLL_ERROR_BASE_MS * 2 ** (state.pollFailures - 1);
    state.pollTimer = setTimeout(refreshCurrent, jitter(Math.min(POLL_ERROR_MAX_MS, backoff)));
    return;
  }
  if (!state.current) {
    state.pollTimer = setTimeout(refreshCurrent, POLL_HOT_MS);
    return;
  }
  const closeAt = parseUtc(state.current.sales_close_at);
  const delay = !state.current.sales_open
    ? POLL_LIVE_MS
    : closeAt - Date.now() < 10 * 60_000
      ? POLL_HOT_MS
      : POLL_IDLE_MS;
  state.pollTimer = setTimeout(refreshCurrent, delay);
}

function connectLotterySocket() {
  const url = `${apiBaseUrl.replace(/^http/, 'ws')}/lottery/ws`;
  let attempts = 0;
  const open = () => {
    const socket = new WebSocket(url);
    socket.onopen = () => {
      attempts = 0;
      refreshCurrent();
    };
    socket.onmessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (data.event !== 'update') return;
      if (data.current) applyPushedCurrent(data.current);
      else refreshCurrent();
    };
    socket.onclose = () => {
      attempts += 1;
      setTimeout(open, jitter(Math.min(30_000, 1000 * 2 ** attempts)));
    };
  };
  open();
}


async function boot() {
  state.machine = createDrawMachine($('draw-canvas'));
  state.machine.onReveal((ball) => {
    if (state.signedIn) renderMyCurrent();
    playHitSound(ball);
  });
  wireAudio();
  wireInfotips();
  renderPickers();
  renderBasket();

  $('sort-best').addEventListener('click', () => setSortBest(true));
  $('sort-bought').addEventListener('click', () => setSortBest(false));
  setSortBest(readSortBest());
  $('lucky-dip').addEventListener('click', pickForMe);
  $('lucky-minus').addEventListener('click', () => stepLuckyCount(-1));
  $('lucky-plus').addEventListener('click', () => stepLuckyCount(1));
  $('lucky-count').addEventListener('change', syncLuckyBatch);
  $('lucky-count').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addLuckyDips();
    }
  });
  $('lucky-batch').addEventListener('click', addLuckyDips);
  $('add-line').addEventListener('click', addLine);
  $('buy-button').addEventListener('click', buyBasket);
  $('history-more').addEventListener('click', () => {
    state.historyPage += 1;
    loadHistory(true);
  });
  $('open-howto').addEventListener('click', () => openModal('howto-modal'));
  $('howto-close').addEventListener('click', closeModals);
  const openHistory = () => {
    state.historyPage = 1;
    loadHistory();
    openModal('history-modal');
  };
  $('open-history').addEventListener('click', openHistory);
  $('open-history-inline').addEventListener('click', openHistory);
  $('history-close').addEventListener('click', closeModals);
  $('open-hosts').addEventListener('click', () => openModal('hosts-modal'));
  $('hosts-close').addEventListener('click', closeModals);
  $('open-rebuy').addEventListener('click', openRebuy);
  $('rebuy-close').addEventListener('click', closeModals);
  $('rebuy-buy').addEventListener('click', buyRebuy);
  $('winner-close').addEventListener('click', dismissWinnerOverlay);
  for (const id of ['howto-modal', 'history-modal', 'hosts-modal', 'rebuy-modal']) {
    $(id).addEventListener('click', (event) => {
      if (event.target === $(id)) closeModals();
    });
  }
  $('replay-button').addEventListener('click', () => {
    const previous = state.current?.previous_result;
    if (previous && !state.machine.isPlaying()) {
      state.machine.play(drawnOrder(previous), previous.bonus_number);
      state.machineDraw = previous.draw_id;
      scheduleMachineReset();
    }
  });
  $('signin-button').addEventListener('click', () =>
    openLoginModal({
      intro: 'Sign in with your OOF account token to buy lottery tickets.',
      onSuccess: (wallet) => setWallet(wallet)
    })
  );
  window.addEventListener('oof-wallet-changed', (event) => setWallet(event.detail));
  window.addEventListener('oof-wallet-live', (event) => {
    if (event.detail) setWallet(event.detail);
  });

  renderHosts(null);
  getLotteryHosts().then(renderHosts);

  await refreshCurrent();
  openModal('howto-modal');
  connectLotterySocket();
  mountChat({
    httpBase: apiBaseUrl,
    wsBase: apiBaseUrl.replace(/^http/, 'ws'),
    game: 'lot',
    roomKey: 'current',
    title: 'Lottery Chat',
  });
  setInterval(tickCountdown, 1000);
  tickCountdown();
  const stats = await lotteryClient.getStats();
  if (stats.ok) renderStats(stats.data);
  if (hasRecentSession()) {
    const wallet = await walletClient.getWallet();
    if (wallet.ok) announceWallet(wallet.data);
    else setWallet(null);
  }
}

boot();
