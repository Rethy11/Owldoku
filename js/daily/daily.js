/* Daily puzzle: settings, date-based seeding, saved progress, countdown */

/* ---------- settings ---------- */
const DAILY = {
  // false brings back the original endless mode: size and difficulty pickers,
  // hints, "New puzzle", and ?p= share links for specific boards.
  enabled: true,

  size: 8,
  difficulty: 'impossible',

  // Puzzle #1 falls on this date. Set it to launch day.
  firstDay: '2026-12-26',

  // The whole world rolls over together, at midnight US Eastern (EST in winter,
  // EDT in summer). null would use each player's own calendar date instead.
  timeZone: 'America/New_York',

  // false = one attempt per day: no "Retry board" after losing all hearts.
  allowRetry: true,

  // Changing this re-rolls every date's puzzle, including today's.
  seed: 'owldoku-daily-v1',

  // Optional hand-picked boards, 'YYYY-MM-DD': share code (the value after
  // ?p= in an endless-mode link). Dates not listed here are generated from
  // the date. A listed board also stays put if the generator code changes.
  pinned: {
    // '2027-01-01': 'OHwwMDAx...',
  }
};

const DAILY_SAVE_KEY = 'owldoku_daily';

/* ---------- dates ---------- */
function dayKey(date = new Date()){
  // en-CA formats as YYYY-MM-DD
  const opts = { year:'numeric', month:'2-digit', day:'2-digit' };
  if(DAILY.timeZone) opts.timeZone = DAILY.timeZone;
  return new Intl.DateTimeFormat('en-CA', opts).format(date);
}

function dayNumber(key){
  const utc = k => { const [y,m,d] = k.split('-').map(Number); return Date.UTC(y, m-1, d); };
  return Math.round((utc(key) - utc(DAILY.firstDay)) / 86400000) + 1;
}

function dayLabel(key){
  const [y,m,d] = key.split('-').map(Number);
  return new Date(y, m-1, d).toLocaleDateString('en-US', { month:'long', day:'numeric' });
}

// Timestamp at which the day key next changes. Searched for, not calculated,
// so it is right for any time zone setting and across daylight saving.
function nextRollover(now = Date.now()){
  const today = dayKey(new Date(now));
  let lo = now, hi = now + 36*3600*1000;
  while(hi - lo > 500){
    const mid = Math.floor((lo+hi)/2);
    if(dayKey(new Date(mid)) === today) lo = mid; else hi = mid;
  }
  return hi;
}

/* ---------- seeded randomness ---------- */
// String -> 32-bit hash (FNV-1a) -> mulberry32 generator. Integer math only,
// so every browser produces the same sequence from the same date.
function seededRandom(str){
  let a = 2166136261;
  for(let i=0;i<str.length;i++) a = Math.imul(a ^ str.charCodeAt(i), 16777619);
  return function(){
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The board for a given date. Same date in, same board out, on every device.
function dailyPuzzleFor(key){
  if(DAILY.pinned[key]){
    const pinned = unpackPuzzle(DAILY.pinned[key]);
    if(pinned && pinned.N === DAILY.size){
      pinned.difficulty = DAILY.difficulty;
      return pinned;
    }
    console.warn('Ignoring invalid pinned puzzle for', key);
  }
  rngSource = seededRandom(`${DAILY.seed}:${key}`);
  try{
    return generatePuzzle(DAILY.size, DAILY.difficulty);
  } finally {
    rngSource = Math.random;
  }
}

/* ---------- today's game ---------- */
let dailyKey = '';          // date of the board on screen
let dailyAttempt = 1;       // goes up with each retry
let dailyRevealed = false;  // true once the title screen has been dismissed

function readDailySave(){
  try{ return JSON.parse(localStorage.getItem(DAILY_SAVE_KEY)); }catch(e){ return null; }
}

// Saved progress for the board on screen, if there is any.
function loadDailySave(){
  const s = readDailySave();
  return (s && s.date === dailyKey && s.code === currentPuzzleCode) ? s : null;
}

function saveDailyProgress(){
  if(!DAILY.enabled || !dailyKey) return;
  // a tab left open from an earlier day must not wipe a newer day's progress
  if((readDailySave()?.date || '') > dailyKey) return;
  const marks = mark.map(row => row.slice());
  // an illegal owl still fading out is not part of the saved board
  if(conflictCell) marks[conflictCell.r][conflictCell.c] = 'empty';
  try{
    localStorage.setItem(DAILY_SAVE_KEY, JSON.stringify({
      date: dailyKey, code: currentPuzzleCode, attempt: dailyAttempt,
      mark: marks, markGlyph, hearts, seconds, solved,
      gameOver: gameOver || hearts === 0
    }));
  }catch(e){ /* storage unavailable — progress just won't survive a reload */ }
}

// Copies saved progress onto a freshly started board (before it is drawn).
function applyDailySave(s){
  dailyAttempt = s.attempt;
  mark = s.mark;
  markGlyph = s.markGlyph;
  hearts = s.hearts;
  seconds = s.seconds;
  solved = s.solved;
  gameOver = s.gameOver;
  hasInteracted = solved || gameOver || seconds > 0 && mark.some(row => row.some(m => m !== 'empty'));
}

// Another tab made a move on the same board: copy it here, so this tab can't
// later overwrite it with older progress. Clock-only saves are ignored.
function syncFromOtherTab(){
  const s = loadDailySave();
  if(!s) return;
  const board = x => JSON.stringify([x.attempt, x.mark, x.markGlyph, x.hearts, x.solved, x.gameOver]);
  const mine = { attempt:dailyAttempt, mark, markGlyph, hearts, solved, gameOver };
  if(board(s) === board(mine)) return;
  clearConflictTimers();
  conflictCell = null;
  hideTip();
  document.getElementById('winOverlay').classList.remove('show');
  document.getElementById('loseOverlay').classList.remove('show');
  stopWinOwlCycle();
  const clock = Math.max(seconds, s.seconds);
  applyDailySave(s);
  startTimer(clock);
  if(solved || gameOver) clearInterval(timerInterval);
  render();
  updateDailyControls();
  if(dailyRevealed) showDailyResult();
}

function startDailyGame(){
  dailyKey = dayKey();
  const puzzle = dailyPuzzleFor(dailyKey);
  if(!puzzle){ flashTip("Couldn't load today's puzzle — try reloading"); return; }
  startPuzzle(puzzle);
}

// Shows the win or lose card for a finished board, e.g. after a reload.
function showDailyResult(){
  if(solved){
    document.getElementById('winStats').textContent = winSummary();
    document.getElementById('winOverlay').classList.add('show');
    startWinOwlCycle();
  } else if(gameOver){
    document.getElementById('loseOverlay').classList.add('show');
  }
}

function onGameRevealed(){
  dailyRevealed = true;
  if(DAILY.enabled) showDailyResult();
}

function updateDailyControls(){
  if(!DAILY.enabled) return;
  const done = solved || gameOver;
  document.getElementById('resultsBtn').hidden = !done;
  document.getElementById('clearBtn').disabled = solved || (gameOver && !DAILY.allowRetry);
}

/* ---------- countdown and rollover ---------- */
let rolloverAt = 0;

function resultCardOpen(){
  return !!document.querySelector('#winOverlay.show, #loseOverlay.show');
}

function tickDaily(){
  if(!dailyKey) return;
  const newDay = dayKey() !== dailyKey;
  let text;
  if(newDay){
    text = 'A new puzzle is ready — close this card to play it.';
  } else {
    if(rolloverAt <= Date.now()) rolloverAt = nextRollover();
    const left = Math.max(0, Math.ceil((rolloverAt - Date.now())/1000));
    const pad = n => String(n).padStart(2,'0');
    text = `Next puzzle in ${pad(Math.floor(left/3600))}:${pad(Math.floor(left/60)%60)}:${pad(left%60)}`;
  }
  document.querySelectorAll('.daily-countdown').forEach(el => el.textContent = text);

  // Reload into the new day, but never pull the board out from under someone
  // who is mid-solve or still looking at their result.
  const midSolve = hasInteracted && !solved && !gameOver;
  if(newDay && !document.hidden && !midSolve && !resultCardOpen()) location.reload();
}

function initDaily(){
  if(!DAILY.enabled) return;
  document.body.classList.add('daily');
  document.getElementById('sizeSelect').value = String(DAILY.size);
  document.getElementById('difficultySelect').value = DAILY.difficulty;
  document.getElementById('shareWinBtn').textContent = 'Share result';
  document.getElementById('shareLoseBtn').textContent = 'Share result';
  document.getElementById('loseText').textContent = DAILY.allowRetry
    ? "Too many owls bumped into each other. Give today's board another go."
    : 'Too many owls bumped into each other. Come back tomorrow for a new board.';
  document.getElementById('retryBtn').hidden = !DAILY.allowRetry;
  document.getElementById('titleDaily').textContent =
    `Daily puzzle #${dayNumber(dayKey())} · ${dayLabel(dayKey())}`;

  document.getElementById('resultsBtn').addEventListener('click', ()=>{ Sound.button(); showDailyResult(); });

  window.addEventListener('storage', e => { if(e.key === DAILY_SAVE_KEY) syncFromOtherTab(); });

  setInterval(tickDaily, 1000);
}
