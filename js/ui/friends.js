// ===== 友達と対戦: 部屋づくり・招待リンク・待合室 =====
const PUBLIC_URL = 'https://sas-news.github.io/hexago/';
const NICK_KEY = 'hexago-nick';
const BASE_TITLE = document.title;

function savedNickname() { try { return localStorage.getItem(NICK_KEY) || ''; } catch (e) { return ''; } }
function rememberNickname(name) { try { name ? localStorage.setItem(NICK_KEY, name) : localStorage.removeItem(NICK_KEY); } catch (e) { } }

// 単一HTMLプロキシ(GAS)やファイルとして開いているときは、友達が開けるURLにならないので公開サイトを案内する
function inviteUrl(code) {
  const own = /^https?:$/.test(location.protocol) && !/googleusercontent\.com$/.test(location.hostname) && window.top === window;
  return (own ? location.origin + location.pathname : PUBLIC_URL) + '#r=' + encodeURIComponent(code);
}
function inviteCodeFromLocation() {
  const m = /[#&]r=([A-Za-z0-9_-]{1,32})(?:&|$)/.exec(location.hash || '');
  return m ? m[1].toUpperCase() : null;
}
// 招待リンクを処理したら、再読み込みで二重に入らないようURLから外す
function clearInviteHash() { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { } }

function openFriends() {
  if (!$('nickIn').value) $('nickIn').value = myNickname || savedNickname();
  $('friendMsg').textContent = '';
  renderRoomUI();
  $('friendModal').classList.remove('hidden');
  if (typeof autoPass === 'function' && autoPass()) autoPass().update();
}

function createRoom(code, keepBoard) {
  if (typeof Peer === 'undefined') { $('friendMsg').textContent = '通信用の部品を読み込めませんでした。ページを再読み込みしてください。'; return; }
  const name = savedNickname() || 'ホスト';
  closePeer();
  if (window.HexagoReplayUI && window.HexagoReplayUI.reset) window.HexagoReplayUI.reset();
  mode = 'online'; selectedMode = 'online'; boardView = 'host'; isHost = true;
  autoRoomCode = !code; myNickname = name;
  // 席は全部空けておく。開始時に空いている席はAIが打つ。
  const wasHuman = [1, 2, 3, 4, 5, 6].find(p => p <= (G ? G.playerCount : playerCount) && seats[p] === 'human') || 1;
  seats = [0, 'human', 'human', 'human', 'human', 'human', 'human'];
  if (keepBoard && G) { playerCount = G.playerCount; pendingSize = G.size; }
  else { build(pendingSize); G = newG(pendingSize); G.phase = 'setup'; setSeen(); prev = -1; resizeCanvas(); }
  roomPool[LOCAL_HOST_ID] = { nickname: name, seat: null };
  startHostPeer(code || makeRoomCode(), name);
  assignSeat(LOCAL_HOST_ID, keepBoard ? wasHuman : 1, name);
  syncSettings(); updateUI();
}

function joinRoom(code, nickname) {
  if (typeof Peer === 'undefined') { $('friendMsg').textContent = '通信用の部品を読み込めませんでした。ページを再読み込みしてください。'; openFriends(); return; }
  closePeer();
  if (window.HexagoReplayUI && window.HexagoReplayUI.reset) window.HexagoReplayUI.reset();
  mode = 'online'; selectedMode = 'online'; boardView = 'participant'; myNickname = nickname || '';
  startGuestPeer(code, nickname);
  syncSettings(); updateUI();
}

// 部屋を出てひとり用の対局に戻る。相手には切断ではなく「退出」と伝える。
function leaveRoom(message) {
  const lines = (isHost ? conns : [hostConn]).filter(c => c && c.open), bye = { t: isHost ? 'closed' : 'leave' };
  const oldPeer = peer;
  lines.forEach(c => { try { c.send(bye); } catch (e) { } });
  // 送り終わる前に閉じると届かないので、通信だけ少し後で片付ける
  if (oldPeer && lines.length) {
    oldPeer.__ignoreNet = true; lines.forEach(c => { c.__ignoreNet = true; });
    conns = []; hostConn = null; peer = null;
    setTimeout(() => { try { oldPeer.destroy(); } catch (e) { } }, 500);
  }
  closePeer();
  mode = 'local'; selectedMode = 'local'; boardView = 'host';
  startQuickGame();
  if (message) { openFriends(); $('friendMsg').textContent = message; }
}

// 開いたらすぐ打てる対局: 9路・自分 対 AI 2人
function startQuickGame() {
  playerCount = 3; pendingSize = 9;
  seats = [0, 'human', 'ai', 'ai', 'ai', 'ai', 'ai'];
  reset(); syncSettings(); resizeCanvas();
}

function memberName(id) { return (roomPool[id] && roomPool[id].nickname) || (id === LOCAL_HOST_ID ? 'ホスト' : '参加者'); }
function canChangeRoom() { return mode === 'online' && isHost && !isMatchRunning(); }

function renderRoomUI() {
  const seatEl = $('roomSeatBtns');
  if (!seatEl) return;
  const inRoom = mode === 'online' && !!roomCode, ready = inRoom && (isHost ? roomOpened : joinedOnce);
  $('friendEntry').classList.toggle('hidden', inRoom);
  $('friendRoom').classList.toggle('hidden', !inRoom);
  $('btnFriends').textContent = inRoom ? '部屋を見る' : '友達と対戦';
  $('keepBoardRow').classList.toggle('hidden', inRoom || !G || !G.hist.length || G.over || G.phase !== 'playing');
  updateNetBar();
  if (!inRoom) return;

  const running = isMatchRunning();
  $('friendTitle').textContent = running ? '対局中の部屋' : '待合室';
  $('roomSt').textContent = netStatus;
  $('roomSt').classList.toggle('hidden', !netStatus);
  $('roomReady').classList.toggle('hidden', !ready);
  $('roomCodeText').textContent = roomCode;
  $('inviteUrl').value = inviteUrl(roomCode);
  $('btnInviteShare').classList.toggle('hidden', !navigator.share);
  if (document.activeElement !== $('roomNick')) $('roomNick').value = myNickname;

  // 人数と盤の大きさ。変えられるのは対局していないときのホストだけ。
  const seated = [1, 2, 3, 4, 5, 6].filter(p => seatOwners[p]).pop() || 0;
  $('roomCountBox').classList.toggle('hidden', !canChangeRoom());
  $('roomSizeBox').classList.toggle('hidden', !canChangeRoom());
  $('roomRule').classList.toggle('hidden', canChangeRoom());
  $('roomRule').textContent = `${running ? G.size : pendingSize}路盤・${running ? G.playerCount : playerCount}人`;
  document.querySelectorAll('#roomCountBtns .opt').forEach(b => {
    b.classList.toggle('on', +b.dataset.count === playerCount);
    b.disabled = +b.dataset.count < seated;
  });
  document.querySelectorAll('#roomSizeBtns .opt').forEach(b => {
    b.classList.toggle('on', +b.dataset.v === pendingSize);
  });

  seatEl.replaceChildren();
  const count = running ? G.playerCount : playerCount;
  const mySeat = Number.isInteger(myRole) && myRole > 0;
  for (let p = 1; p <= count; p++) {
    const owner = seatOwners[p], away = !owner && disconnectedNicknames[p];
    const row = document.createElement('div'); row.className = 'room-row';
    const dot = document.createElement('span'); dot.className = 'dot shrink-0';
    dot.style.background = playerFill(p); dot.style.borderColor = playerStroke(p);
    const name = document.createElement('span'); name.className = 'flex-1 min-w-0 truncate';
    if (owner) {
      name.textContent = memberName(owner) + (p === myRole ? '（あなた）' : owner === LOCAL_HOST_ID ? '（ホスト）' : '');
      name.classList.add('font-bold');
    } else {
      name.textContent = away ? `${away}（切断中・AIが代打ち）` : seats[p] === 'ai' ? 'AI' : running ? '空席（AIが代打ち）' : '空席（このまま始めるとAI）';
      name.classList.add('text-neutral-500');
    }
    row.append(dot, name);
    const add = (text, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'opt opt-sm shrink-0'; b.textContent = text; b.onclick = fn; row.appendChild(b); };
    if (p === myRole) add('観戦にまわる', () => leaveMySeat(p));
    else if (away && isHost) add('席を空ける', () => { delete disconnectedNicknames[p]; seatNicknames[p] = ''; seatCids[p] = null; seats[p] = 'human'; syncSettings(); updateUI(); sync(); });
    else if (!owner && !away && !mySeat && seats[p] !== 'ai') add('ここに座る', () => {
      if (isHost) claimLocalHostSeat(p);
      else if (hostConn && hostConn.open) hostConn.send({ t: 'claim', seat: p });
    });
    seatEl.appendChild(row);
  }
  const watchers = Object.keys(roomPool).filter(id => !roomPool[id].seat).map(memberName);
  $('roomPool').textContent = watchers.length ? '観戦: ' + watchers.join('、') : '';
  $('btnRoomStart').classList.toggle('hidden', !isHost || running);
  $('btnRoomStart').textContent = G && G.over ? '次の対局を始める' : '対局を始める';
  $('roomWait').classList.toggle('hidden', isHost || running);
}

// 盤面の上の一行。オンラインで「いま誰を待っているか」を、設定を開かなくても分かるようにする。
let myTurnShown = false;
function updateNetBar() {
  const bar = $('netBar');
  if (!bar || !G) return;
  const online = mode === 'online' && !!roomCode;
  const myTurn = online && !G.over && G.phase === 'playing' && mine();
  let text = '';
  if (online) {
    if (netStatus) text = netStatus;
    else if (G.phase === 'setup') text = isHost ? '友達を待っています。そろったら左上の「部屋を見る」から開始できます。' : 'ホストが始めるのを待っています。';
    else if (G.over) text = isHost ? '対局終了。「もう一度遊ぶ」で次の対局を始められます。' : '対局終了。次の対局はホストが始めます。';
    else if (G.phase === 'dead') text = '死に石を確認しています。';
    else if (myTurn) text = 'あなたの番です';
    else text = `${playerDisplayName(G.turn)} の番です${aiSeatOf(G.turn) ? '（AI）' : ''}`;
  }
  bar.textContent = text;
  bar.classList.toggle('hidden', !text);
  bar.classList.toggle('is-mine', myTurn && !netStatus);
  document.title = myTurn && document.hidden ? '● あなたの番 - HEXAGO' : BASE_TITLE;
  if (myTurn && !myTurnShown && snd.ctx) snd.tone([660, 880], .1, 'sine', .15, .09);
  myTurnShown = myTurn;
  const again = $('btnAgain'), waitHost = online && !isHost;
  again.disabled = waitHost; again.classList.toggle('opacity-50', waitHost);
  again.textContent = waitHost ? '次の対局はホストが始めます' : 'もう一度遊ぶ';
  const hint = $('firstHint');
  if (hint) hint.classList.toggle('hidden', online || hintSeen || G.over || G.hist.length > 0);
}
let hintSeen = false;
try { hintSeen = localStorage.getItem('hexago-hint-seen') === '1'; } catch (e) { }
function dismissHint() { hintSeen = true; try { localStorage.setItem('hexago-hint-seen', '1'); } catch (e) { } updateNetBar(); }

// 入力欄の名前を確かめて覚える。空欄なら名前なし(自動で付く)。
function readNickname(field) {
  const raw = field.value.trim(), checked = raw ? validateNickname(raw) : { ok: true, value: '' };
  if (!checked.ok) { $('friendMsg').textContent = checked.message; return null; }
  rememberNickname(checked.value);
  $('friendMsg').textContent = '';
  return checked.value;
}

$('btnFriends').onclick = () => { snd.click(); openFriends(); };
$('btnCloseFriends').onclick = () => closeModal($('friendModal'));
$('btnHintClose').onclick = dismissHint;
$('btnHintRules').onclick = () => $('btnOpenRules').click();
$('btnCreate').onclick = () => {
  snd.click();
  if (readNickname($('nickIn')) === null) return;
  let code = null;
  if ($('hostRoomId').value.trim()) {
    const checked = validateRoomId($('hostRoomId').value);
    if (!checked.ok) { $('friendMsg').textContent = checked.message; return; }
    code = checked.value;
  }
  createRoom(code, !$('keepBoardRow').classList.contains('hidden') && $('keepBoard').checked);
};
$('btnJoin').onclick = () => {
  snd.click();
  // 招待リンクをそのまま貼られても通す
  const raw = $('roomIn').value.trim(), link = /[#&]r=([A-Za-z0-9_-]+)/.exec(raw);
  const checked = validateRoomId(link ? link[1] : raw);
  if (!checked.ok) { $('friendMsg').textContent = checked.message; return; }
  const name = readNickname($('nickIn'));
  if (name !== null) joinRoom(checked.value, name);
};
$('btnRoomNick').onclick = () => {
  const name = readNickname($('roomNick'));
  if (!name) return;
  $('roomNick').blur();
  if (isHost) setMemberNickname(LOCAL_HOST_ID, name);
  else if (hostConn && hostConn.open) { myNickname = name; hostConn.send({ t: 'rename', nickname: name }); }
};
$('btnInviteCopy').onclick = async () => {
  const field = $('inviteUrl'), b = $('btnInviteCopy');
  let ok = false;
  try { await navigator.clipboard.writeText(field.value); ok = true; }
  catch (e) { field.focus(); field.select(); try { ok = document.execCommand('copy'); } catch (e2) { } }
  b.textContent = ok ? 'コピーしました' : '長押しでコピー';
  setTimeout(() => { b.textContent = 'リンクをコピー'; }, 2000);
};
$('btnInviteShare').onclick = async () => {
  try { await navigator.share({ title: 'HEXAGO', text: '六角形の盤で打つ囲碁、一緒にやろう', url: $('inviteUrl').value }); } catch (e) { }
};
document.querySelectorAll('#roomCountBtns .opt').forEach(b => b.onclick = () => {
  if (!canChangeRoom()) return;
  snd.click(); playerCount = +b.dataset.count; roomConfigChanged();
});
document.querySelectorAll('#roomSizeBtns .opt').forEach(b => b.onclick = () => {
  if (!canChangeRoom()) return;
  snd.click(); pendingSize = +b.dataset.v; roomConfigChanged();
});
$('btnRoomStart').onclick = () => { snd.click(); if (reset()) closeModal($('friendModal')); };
$('btnLeaveRoom').onclick = () => {
  snd.click();
  if ((isHost ? conns.length : isMatchRunning() && myRole) &&
    !confirm(isHost ? '部屋を閉じますか？ 参加者全員の対局が終わります。' : '部屋を出ますか？ あなたの席はAIが引き継ぎます。')) return;
  leaveRoom();
};
document.addEventListener('visibilitychange', updateNetBar);

function openInvite(code) {
  clearInviteHash();
  if (mode === 'online' && roomCode === code) { openFriends(); return; }
  joinRoom(code, savedNickname());
  openFriends();
}
window.addEventListener('hashchange', () => { const code = inviteCodeFromLocation(); if (code) openInvite(code); });
