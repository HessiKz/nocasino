import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import zlib from 'node:zlib';
import { HTML as HOME_HTML, ZLIB_BYTES as HOME_ZLIB } from 'lib/widgets/home';
import { HTML as FLIP_HTML, ZLIB_BYTES as FLIP_ZLIB } from 'lib/widgets/selftest-flip';
import { HTML as DICE_HTML, ZLIB_BYTES as DICE_ZLIB } from 'lib/widgets/dice';
import { HTML as SLOTS_HTML, ZLIB_BYTES as SLOTS_ZLIB } from 'lib/widgets/slots';
import { HTML as BJ_HTML, ZLIB_BYTES as BJ_ZLIB } from 'lib/widgets/blackjack';
import { HTML as POKER_HTML, ZLIB_BYTES as POKER_ZLIB } from 'lib/widgets/poker';
import { selftestFlipPlugin } from 'lib/games/selftest-flip';
import { dicePlugin } from 'lib/games/dice';
import { slotsPlugin } from 'lib/games/slots';
import { blackjackPlugin } from 'lib/games/blackjack';
import { pokerPlugin } from 'lib/games/poker';

function runWidgetCheck(fileOrDash, chatDataObj, stdinText) {
  const args = [
    '-B', 'skills/telegram-widget/scripts/widget.py', 'check', fileOrDash,
    '--chat-data', JSON.stringify(chatDataObj),
  ];
  const out = execFileSync('python3', args, {
    input: stdinText,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true, `widget.py check failed: ${out}`);
  assert.equal(parsed.errors.length, 0);
  return parsed;
}

test('built widgets stay <= 3800B zlib, wire selftestFlipPlugin.widgetHtml, and pass widget.py check', () => {
  assert.equal(typeof HOME_HTML, 'string');
  assert.equal(typeof FLIP_HTML, 'string');
  assert.equal(typeof DICE_HTML, 'string');
  assert.equal(typeof SLOTS_HTML, 'string');
  assert.equal(typeof BJ_HTML, 'string');
  assert.equal(typeof POKER_HTML, 'string');
  assert.equal(HOME_ZLIB > 0 && HOME_ZLIB <= 3800, true, `HOME_ZLIB=${HOME_ZLIB}`);
  assert.equal(FLIP_ZLIB > 0 && FLIP_ZLIB <= 3800, true, `FLIP_ZLIB=${FLIP_ZLIB}`);
  assert.equal(DICE_ZLIB > 0 && DICE_ZLIB <= 3800, true, `DICE_ZLIB=${DICE_ZLIB}`);
  assert.equal(SLOTS_ZLIB > 0 && SLOTS_ZLIB <= 3800, true, `SLOTS_ZLIB=${SLOTS_ZLIB}`);
  assert.equal(BJ_ZLIB > 0 && BJ_ZLIB <= 3800, true, `BJ_ZLIB=${BJ_ZLIB}`);
  assert.equal(POKER_ZLIB > 0 && POKER_ZLIB <= 3800, true, `POKER_ZLIB=${POKER_ZLIB}`);
  assert.equal(HOME_ZLIB, zlib.deflateSync(Buffer.from(HOME_HTML, 'utf8'), { level: 9 }).length);
  assert.equal(FLIP_ZLIB, zlib.deflateSync(Buffer.from(FLIP_HTML, 'utf8'), { level: 9 }).length);
  assert.equal(DICE_ZLIB, zlib.deflateSync(Buffer.from(DICE_HTML, 'utf8'), { level: 9 }).length);
  assert.equal(SLOTS_ZLIB, zlib.deflateSync(Buffer.from(SLOTS_HTML, 'utf8'), { level: 9 }).length);
  assert.equal(BJ_ZLIB, zlib.deflateSync(Buffer.from(BJ_HTML, 'utf8'), { level: 9 }).length);
  assert.equal(POKER_ZLIB, zlib.deflateSync(Buffer.from(POKER_HTML, 'utf8'), { level: 9 }).length);
  assert.equal(selftestFlipPlugin.widgetHtml, FLIP_HTML);
  assert.equal(dicePlugin.widgetHtml, null);
  assert.equal(dicePlugin.resultWidgetHtml, DICE_HTML);
  assert.equal(slotsPlugin.widgetHtml, null);
  assert.equal(slotsPlugin.resultWidgetHtml, SLOTS_HTML);
  assert.equal(blackjackPlugin.widgetHtml, BJ_HTML);
  assert.equal(pokerPlugin.widgetHtml, POKER_HTML);

  const sampleHome = {
    n: 'Alex',
    b: 1000,
    d: 1,
    cb: 0,
    csh: '',
    tab: 'h',
    g: [],
    tx: [['+1000', 'Welcome bonus'], ['-50', 'Self-Test Flip']],
    top: [['Alex', 1000, 1], ['Bob', 900, 2]],
    rk: 1,
    msg: 'Daily +200 ready',
  };
  const sampleHomeComeback = {
    n: 'Alex',
    b: 0,
    d: 0,
    cb: 1,
    csh: '0123456789abcdef',
    tab: 't',
    g: ['Dice'],
    tx: [],
    top: [['Bob', 1500, 1]],
    rk: 2,
    msg: '',
  };

  runWidgetCheck('widgets-src/home.html', sampleHome);
  const homeBuilt = runWidgetCheck('-', sampleHome, HOME_HTML);
  assert.equal(homeBuilt.stats.compressed_bytes > 0 && homeBuilt.stats.compressed_bytes <= 3800, true);
  runWidgetCheck('-', sampleHomeComeback, HOME_HTML);

  const sampleFlipPick = {
    id: 'rm000001',
    ph: 'pick',
    b: 50,
    pot: 100,
    p0: 'Alex',
    p1: 'Bob',
    turn: 1,
    pk: '',
    out: '',
    win: 0,
    pay: 0,
    sh: '0123456789abcdef',
    ss: '',
  };
  const sampleFlipSettled = {
    id: 'rm000001',
    ph: 'settled',
    b: 50,
    pot: 100,
    p0: 'Alex',
    p1: 'Bob',
    turn: 0,
    pk: 'h',
    out: 'h',
    win: 1,
    pay: 100,
    sh: '0123456789abcdef',
    ss: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
  };

  const sampleFlipReady = {
    id: 'rm000001',
    ph: 'ready',
    b: 50,
    pot: 100,
    p0: 'Alex',
    p1: 'Bob',
    turn: 0,
    pk: 'h',
    out: 't',
    win: -1,
    pay: 0,
    sh: '0123456789abcdef',
    ss: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
  };

  runWidgetCheck('widgets-src/selftest-flip.html', sampleFlipPick);
  const flipBuilt = runWidgetCheck('-', sampleFlipPick, FLIP_HTML);
  assert.equal(flipBuilt.stats.compressed_bytes > 0 && flipBuilt.stats.compressed_bytes <= 3800, true);
  assert.equal(flipBuilt.warnings.length, 0);
  runWidgetCheck('-', sampleFlipReady, FLIP_HTML);
  runWidgetCheck('-', sampleFlipSettled, FLIP_HTML);

  const sampleDiceWin = { id: 'd0000001', b: 25, pot: 25, pl: 'Alex', v: 6, lb: 'High Six · 3×', win: 1, pay: 75 };
  const sampleDiceLose = { id: 'd0000002', b: 25, pot: 25, pl: 'Alex', v: 2, lb: 'Low Roll', win: -1, pay: 0 };
  runWidgetCheck('widgets-src/dice.html', sampleDiceWin);
  const diceBuilt = runWidgetCheck('-', sampleDiceWin, DICE_HTML);
  assert.equal(diceBuilt.stats.compressed_bytes > 0 && diceBuilt.stats.compressed_bytes <= 3800, true);
  assert.equal(diceBuilt.warnings.length, 0);
  runWidgetCheck('-', sampleDiceLose, DICE_HTML);

  const sampleSlotsJackpot = { id: 's0000001', b: 10, pot: 10, v: 64, r: [3, 3, 3], m: 10, lb: 'JACKPOT 7·7·7', win: 1, pay: 100 };
  const sampleSlotsMiss = { id: 's0000002', b: 10, pot: 10, v: 5, r: [0, 1, 0], m: 0, lb: 'NO MATCH', win: -1, pay: 0 };
  runWidgetCheck('widgets-src/slots.html', sampleSlotsJackpot);
  const slotsBuilt = runWidgetCheck('-', sampleSlotsJackpot, SLOTS_HTML);
  assert.equal(slotsBuilt.stats.compressed_bytes > 0 && slotsBuilt.stats.compressed_bytes <= 3800, true);
  assert.equal(slotsBuilt.warnings.length, 0);
  runWidgetCheck('-', sampleSlotsMiss, SLOTS_HTML);

  const sampleBjPlay = {
    id: 'bj000001',
    ph: 'play',
    b: 20,
    st: 20,
    dbl: 0,
    pc: [0, 18],
    dc: [22, -1],
    ps: 17,
    psoft: 1,
    ds: 10,
    dh: 1,
    lb: 'In Play',
    win: null,
    pay: 0,
    sh: '0123456789ab',
    ss: '',
  };
  const sampleBjWin = {
    id: 'bj000001',
    ph: 'settled',
    b: 20,
    st: 40,
    dbl: 1,
    pc: [5, 17, 25],
    dc: [22, 31, 47],
    ps: 21,
    psoft: 0,
    ds: 25,
    dh: 0,
    lb: 'Dealer Bust',
    win: 1,
    pay: 80,
    sh: '0123456789ab',
    ss: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
  };
  runWidgetCheck('widgets-src/blackjack.html', sampleBjPlay);
  const bjBuilt = runWidgetCheck('-', sampleBjPlay, BJ_HTML);
  assert.equal(bjBuilt.stats.compressed_bytes > 0 && bjBuilt.stats.compressed_bytes <= 3800, true);
  assert.equal(bjBuilt.warnings.length, 0);
  runWidgetCheck('-', sampleBjWin, BJ_HTML);

  assert.match(FLIP_HTML, /id="faceH"/);
  assert.match(FLIP_HTML, /id="faceT"/);
  assert.match(FLIP_HTML, /prefers-reduced-motion/);
  assert.match(FLIP_HTML, /Tap the coin to flip!/);
  assert.match(FLIP_HTML, /notificationOccurred/);
  assert.match(FLIP_HTML, /selectionChanged/);
  assert.match(DICE_HTML, /prefers-reduced-motion/);
  assert.match(DICE_HTML, /notificationOccurred/);
  assert.match(SLOTS_HTML, /prefers-reduced-motion/);
  assert.match(SLOTS_HTML, /notificationOccurred/);
  assert.match(BJ_HTML, /prefers-reduced-motion/);
  assert.match(BJ_HTML, /notificationOccurred/);

  const samplePokerSolo = {
    id: 'pk000001',
    m: 's',
    ph: 'play',
    sr: 'fl',
    b: 20,
    st: 20,
    pot: 20,
    pc: [0, 12],
    bd: [10, 11, 22],
    dc: [-1, -1],
    phn: 'One Pair',
    dhn: '',
    op: [],
    turn: 1,
    lb: 'Flop',
    win: null,
    pay: 0,
    sh: '0123456789ab',
    ss: '',
  };
  const samplePokerGroup = {
    id: 'pk000002',
    m: 'g',
    ph: 'settled',
    sr: 'sd',
    b: 20,
    st: 40,
    pot: 120,
    pc: [0, 13],
    bd: [12, 25, 38, 9, 10],
    dc: [-1, -1],
    phn: 'Full House',
    dhn: '',
    op: [
      { n: 'Bob', f: 0, t: 0, w: 0, c: [5, 18], h: 'Two Pair' },
      { n: 'Cam', f: 1, t: 0, w: 0, c: [-1, -1] },
    ],
    turn: 0,
    lb: 'Full House',
    win: 1,
    pay: 120,
    sh: '0123456789ab',
    ss: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
  };
  runWidgetCheck('widgets-src/poker.html', samplePokerSolo);
  const pkBuilt = runWidgetCheck('-', samplePokerSolo, POKER_HTML);
  assert.equal(pkBuilt.stats.compressed_bytes > 0 && pkBuilt.stats.compressed_bytes <= 3800, true);
  assert.deepEqual(
    pkBuilt.warnings.filter((w) => w.rule !== 'js-requests'),
    [],
  );
  runWidgetCheck('-', samplePokerGroup, POKER_HTML);
  assert.match(POKER_HTML, /prefers-reduced-motion/);
});

