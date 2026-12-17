import {
  auth, db, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  updatePassword, reauthenticateWithCredential, EmailAuthProvider,
  collection, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, addDoc,
  onSnapshot, query, where, orderBy, limit, writeBatch, serverTimestamp
} from './firebase.js';
import { firebaseConfig, SETTINGS } from './config.js';
import {
  $, h, tsMs, fmtTime, fmtDay, fmtShort, isSameDay, fmtSize, fileEmoji, safeUrl, linkify,
  avatar, groupAvatar, paintAvatar, toast, toastErr
} from './utils.js';
import { uploadFile, shrinkImage, cloudinaryReady, uploadErrorText } from './upload.js';

// ═════════════════════════════════════════════════════════════════════════════
//  Status
// ═════════════════════════════════════════════════════════════════════════════
const MAIL = '@' + SETTINGS.emailDomain;
const USER_RE = /^[a-z0-9_]{3,20}$/;
const MAX_BYTES = SETTINGS.maxFileMB * 1024 * 1024;
const coarse = window.matchMedia('(pointer:coarse)').matches;
const narrow = () => window.matchMedia('(max-width: 820px)').matches;

const S = {
  me: null, myName: '',
  chats: new Map(),            // chatId -> { id, type, members, name?, createdBy?, lastMessage? }
  names: new Map(),            // uid -> gebruikersnaam
  incoming: [], outgoing: [],  // vriendschapsverzoeken
  chatsReady: false, inReady: false,
  current: null, tab: 'chats',
  msgLimit: SETTINGS.messagesPerPage, loadingMore: false, forceBottom: false, firstRender: true,
  staged: [],                  // { file, preview }
  sending: false,
  unsubs: [], msgUnsub: null,
  seen: {},                    // chatId -> tijd van laatst gelezen bericht (ms)
  localAdds: new Set(),        // chats die ik zelf net heb gemaakt (geen melding)
  pendingOpen: null,           // gesprek dat geopend moet worden zodra het in de lijst staat
  repaintModal: null
};
const ui = {};                 // verwijzingen naar elementen van het open gesprek
const pendingNames = new Set();
let authMode = 'login';

const norm = s => String(s || '').trim().toLowerCase().replace(/^@/, '');
const otherUid = chat => chat.members.find(u => u !== S.me) || S.me;
const nameOf = uid => S.names.get(uid) || '…';
const chatTitle = chat => chat.type === 'group' ? (chat.name || 'Groep') : nameOf(otherUid(chat));
const chatMs = chat => tsMs(chat.lastMessage?.at) || tsMs(chat.createdAt);
const isUnread = chat => !!chat.lastMessage && chat.lastMessage.uid !== S.me && tsMs(chat.lastMessage.at) > (S.seen[chat.id] || 0);
const friendChats = () => [...S.chats.values()].filter(c => c.type === 'dm');
const friendUids = () => friendChats().map(otherUid);

// ═════════════════════════════════════════════════════════════════════════════
//  Schermen
// ═════════════════════════════════════════════════════════════════════════════
function showScreen(name) {
  $('#boot').hidden = true;
  $('#setup').hidden = name !== 'setup';
  $('#auth').hidden = name !== 'auth';
  $('#app').hidden = name !== 'app';
}

// ═════════════════════════════════════════════════════════════════════════════
//  Inloggen / account maken (alleen gebruikersnaam + wachtwoord)
// ═════════════════════════════════════════════════════════════════════════════
function setAuthMode(mode) {
  authMode = mode;
  $('#mode-login').classList.toggle('active', mode === 'login');
  $('#mode-signup').classList.toggle('active', mode === 'signup');
  $('#pass2-row').hidden = mode !== 'signup';
  $('#auth-hint').hidden = mode !== 'signup';
  $('#auth-submit').textContent = mode === 'signup' ? 'Account maken' : 'Inloggen';
  $('#auth-pass').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  authMessage('');
}
function authMessage(text, kind = 'error') {
  const el = $('#auth-msg');
  el.hidden = !text; el.textContent = text; el.className = 'msg-line ' + kind;
}
function authErrorText(err) {
  switch (err?.code) {
    case 'auth/email-already-in-use': return 'Deze gebruikersnaam is al bezet. Kies een andere.';
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password': return 'Verkeerde gebruikersnaam of wachtwoord.';
    case 'auth/weak-password': return 'Kies een wachtwoord van minstens 6 tekens.';
    case 'auth/too-many-requests': return 'Te veel pogingen. Wacht even en probeer opnieuw.';
    case 'auth/network-request-failed': return 'Geen verbinding. Check je internet.';
    case 'auth/operation-not-allowed': return 'Inloggen met e-mail/wachtwoord staat nog uit in Firebase. Zet het aan (README stap 2).';
    case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
    case 'auth/invalid-api-key': return 'De Firebase API key in js/config.js klopt niet.';
    default: return 'Er ging iets mis (' + (err?.code || err?.message || 'onbekend') + ').';
  }
}
async function submitAuth(e) {
  e.preventDefault();
  const user = norm($('#auth-user').value), pass = $('#auth-pass').value;
  if (!USER_RE.test(user)) return authMessage('Gebruikersnaam: 3 tot 20 tekens, alleen letters (a-z), cijfers en _');
  if (pass.length < 6) return authMessage('Je wachtwoord moet minstens 6 tekens hebben.');
  if (authMode === 'signup' && pass !== $('#auth-pass2').value) return authMessage('De twee wachtwoorden zijn niet hetzelfde.');
  const btn = $('#auth-submit'); btn.disabled = true; authMessage('');
  try {
    if (authMode === 'signup') await createUserWithEmailAndPassword(auth, user + MAIL, pass);
    else await signInWithEmailAndPassword(auth, user + MAIL, pass);
  } catch (err) { authMessage(authErrorText(err)); }
  finally { btn.disabled = false; }
}

function boot() {
  if (String(firebaseConfig.apiKey).startsWith('PLAK_HIER')) { showScreen('setup'); return; }
  wireStatic();
  onAuthStateChanged(auth, user => {
    if (user) { if (S.me !== user.uid) startSession(user); }
    else { endSession(); showScreen('auth'); }
  });
}

// ═════════════════════════════════════════════════════════════════════════════
//  Sessie
// ═════════════════════════════════════════════════════════════════════════════
function startSession(user) {
  S.me = user.uid;
  S.myName = (user.email || '').split('@')[0];
  S.names.set(S.me, S.myName);
  try { S.seen = JSON.parse(localStorage.getItem('kkk2_seen_' + S.me) || '{}'); } catch { S.seen = {}; }
  showScreen('app');
  renderUserBar(); renderChatList(); renderFriends(); renderEmpty();
  setTab('chats');
  ensureProfile();
  subscribe();
}
function endSession() {
  S.unsubs.forEach(u => { try { u(); } catch { /* ok */ } });
  S.unsubs = [];
  if (S.msgUnsub) { try { S.msgUnsub(); } catch { /* ok */ } S.msgUnsub = null; }
  S.me = null; S.chats.clear(); S.incoming = []; S.outgoing = []; S.current = null;
  S.chatsReady = false; S.inReady = false; S.staged = []; S.sending = false; S.seen = {};
  document.body.classList.remove('in-chat');
  document.title = 'KKK Chat';
  document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
  $('#auth-pass').value = ''; $('#auth-pass2').value = '';
}
async function ensureProfile() {
  try {
    const ref = doc(db, 'users', S.me);
    const snap = await getDoc(ref);
    if (!snap.exists()) await setDoc(ref, { username: S.myName, createdAt: serverTimestamp() });
  } catch (e) {
    console.error(e);
    toastErr('Je profiel kon niet worden opgeslagen (' + (e.code || e.message) + '). Zijn de Firestore-rules gepubliceerd? Zie README stap 3.');
  }
}

function listenErr(what) {
  let shown = false;
  return err => {
    console.warn(what, err);
    if (shown) return; shown = true;
    toastErr(`Kan ${what} niet laden (${err.code || err.message}). ` +
      (err.code === 'permission-denied' ? 'Controleer of de Firestore-rules zijn gepubliceerd (README stap 3).' : ''));
  };
}

function subscribe() {
  const me = S.me;
  S.unsubs.push(onSnapshot(query(collection(db, 'chats'), where('members', 'array-contains', me)), onChats, listenErr('je gesprekken')));
  S.unsubs.push(onSnapshot(query(collection(db, 'requests'), where('to', '==', me)), snap => {
    const first = !S.inReady;
    S.incoming = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (!first) snap.docChanges().forEach(c => {
      if (c.type === 'added') resolveNames([c.doc.data().from]).then(() =>
        toast(`@${nameOf(c.doc.data().from)} wil je vriend worden`, { title: 'Vriendschapsverzoek', onClick: () => setTab('friends') }));
    });
    S.inReady = true;
    resolveNames(S.incoming.map(r => r.from));
    renderFriends(); renderBadges();
  }, listenErr('vriendschapsverzoeken')));
  S.unsubs.push(onSnapshot(query(collection(db, 'requests'), where('from', '==', me)), snap => {
    S.outgoing = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    resolveNames(S.outgoing.map(r => r.to));
    renderFriends();
  }, listenErr('je verstuurde verzoeken')));
}

// ═════════════════════════════════════════════════════════════════════════════
//  Namen opzoeken (uid → gebruikersnaam), met cache
// ═════════════════════════════════════════════════════════════════════════════
async function resolveNames(uids) {
  const need = [...new Set(uids)].filter(u => u && !S.names.has(u) && !pendingNames.has(u));
  if (!need.length) return;
  need.forEach(u => pendingNames.add(u));
  await Promise.all(need.map(async u => {
    try {
      const s = await getDoc(doc(db, 'users', u));
      S.names.set(u, s.exists() ? s.data().username : '(onbekend)');
    } catch { S.names.set(u, '(onbekend)'); }
    finally { pendingNames.delete(u); }
  }));
  refreshNames();
}
function refreshNames() {
  document.querySelectorAll('[data-uname]').forEach(el => { el.textContent = nameOf(el.dataset.uname); });
  document.querySelectorAll('[data-uav]').forEach(el => paintAvatar(el, nameOf(el.dataset.uav)));
  renderChatList(); renderFriends(); renderChatHeader();
  if (S.repaintModal) S.repaintModal();
}
const nameEl = (uid, cls = '') => h('span', { class: cls, dataset: { uname: uid } }, nameOf(uid));
function userAvatar(uid, cls = '') { const a = avatar(nameOf(uid), cls); a.dataset.uav = uid; return a; }

// ═════════════════════════════════════════════════════════════════════════════
//  Gesprekkenlijst
// ═════════════════════════════════════════════════════════════════════════════
function onChats(snap) {
  const first = !S.chatsReady;
  for (const ch of snap.docChanges()) {
    const id = ch.doc.id;
    if (ch.type === 'removed') {
      S.chats.delete(id);
      if (S.current === id) closeChat();
      continue;
    }
    const data = { id, ...ch.doc.data({ serverTimestamps: 'estimate' }) };
    const prev = S.chats.get(id);
    S.chats.set(id, data);
    if (!first) maybeNotify(prev, data, ch.type);
  }
  S.chatsReady = true;
  resolveNames([...S.chats.values()].flatMap(c => c.members));
  renderChatList(); renderFriends(); renderBadges();
  if (S.pendingOpen && S.chats.has(S.pendingOpen)) { const id = S.pendingOpen; S.pendingOpen = null; openChat(id); }
  if (S.current && S.chats.has(S.current)) {
    renderChatHeader();
    if (!document.hidden) markSeen(S.current);
  }
  if (S.repaintModal) S.repaintModal();
}

function maybeNotify(prev, chat, type) {
  if (type === 'added' && chat.type === 'dm' && !chat.lastMessage && !S.localAdds.has(chat.id)) {
    resolveNames(chat.members).then(() =>
      toast(`@${nameOf(otherUid(chat))} is nu je vriend`, { title: 'Nieuwe vriend', kind: 'ok', onClick: () => openChat(chat.id) }));
    return;
  }
  if (type === 'added' && chat.type === 'group' && chat.createdBy !== S.me && !S.localAdds.has(chat.id)) {
    toast(`Je bent toegevoegd aan de groep "${chat.name}"`, { title: 'Nieuwe groep', onClick: () => openChat(chat.id) });
    return;
  }
  const lm = chat.lastMessage;
  if (!lm || lm.uid === S.me) return;
  if (tsMs(lm.at) <= tsMs(prev?.lastMessage?.at)) return;
  if (S.current === chat.id && !document.hidden) return;
  resolveNames([lm.uid]).then(() => {
    const who = nameOf(lm.uid);
    const title = chat.type === 'group' ? `${chat.name} · @${who}` : '@' + who;
    if (document.hidden) desktopNotify(title, lm.text || 'Nieuw bericht', chat.id);
    else toast(lm.text || 'Nieuw bericht', { title, onClick: () => openChat(chat.id) });
  });
}
function desktopNotify(title, body, chatId) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag: chatId });
    n.onclick = () => { window.focus(); openChat(chatId); n.close(); };
  } catch { /* sommige mobiele browsers staan dit niet toe */ }
}

function markSeen(id) {
  const chat = S.chats.get(id); if (!chat) return;
  const at = tsMs(chat.lastMessage?.at);
  if (at > (S.seen[id] || 0)) {
    S.seen[id] = at;
    try { localStorage.setItem('kkk2_seen_' + S.me, JSON.stringify(S.seen)); } catch { /* ok */ }
    renderChatList(); renderBadges();
  }
}

function renderBadges() {
  const unread = [...S.chats.values()].filter(isUnread).length;
  $('#dot-chats').hidden = unread === 0;
  const n = S.incoming.length;
  $('#badge-friends').hidden = n === 0; $('#badge-friends').textContent = String(n);
  document.title = (unread || n ? '• ' : '') + 'KKK Chat';
}

function renderChatList() {
  const box = $('#chat-list'); if (!box) return;
  const chats = [...S.chats.values()].sort((a, b) => chatMs(b) - chatMs(a));
  if (!chats.length) {
    box.replaceChildren(h('div', { class: 'empty-hint' }, S.chatsReady
      ? 'Nog geen gesprekken. Voeg een vriend toe via het tabblad "Vrienden", of maak een groep.'
      : 'Laden…'));
    return;
  }
  box.replaceChildren(...chats.map(chat => {
    const lm = chat.lastMessage;
    let preview = 'Zeg hallo 👋';
    if (lm) preview = (lm.uid === S.me ? 'Jij: ' : (chat.type === 'group' ? nameOf(lm.uid) + ': ' : '')) + (lm.text || '');
    const dm = chat.type === 'dm';
    return h('button', { type: 'button', class: 'item' + (S.current === chat.id ? ' active' : '') + (isUnread(chat) ? ' unread' : ''), dataset: { chat: chat.id },
      onClick: () => openChat(chat.id) },
      dm ? userAvatar(otherUid(chat)) : groupAvatar(chat.name),
      h('div', { class: 'meta' },
        h('div', { class: 'top' }, h('span', { class: 'name' }, chatTitle(chat)), h('span', { class: 'time' }, fmtShort(chatMs(chat)))),
        h('div', { class: 'preview' }, preview)),
      isUnread(chat) ? h('span', { class: 'unread-dot', 'aria-label': 'ongelezen' }) : null);
  }));
}

function setTab(tab) {
  S.tab = tab;
  $('#tab-chats').classList.toggle('active', tab === 'chats');
  $('#tab-friends').classList.toggle('active', tab === 'friends');
  $('#pane-chats').hidden = tab !== 'chats';
  $('#pane-friends').hidden = tab !== 'friends';
  if (tab === 'friends') setTimeout(() => { if (!narrow()) $('#friend-input').focus(); }, 30);
}

// ═════════════════════════════════════════════════════════════════════════════
//  Vrienden
// ═════════════════════════════════════════════════════════════════════════════
function friendMessage(text, kind = 'error') {
  const el = $('#friend-msg');
  el.hidden = !text; el.textContent = text; el.className = 'msg-line ' + kind;
}

async function addFriend(e) {
  e.preventDefault();
  const name = norm($('#friend-input').value);
  if (!name) return;
  if (!USER_RE.test(name)) return friendMessage('Dat is geen geldige gebruikersnaam.');
  if (name === S.myName) return friendMessage('Dat ben jijzelf 😄');
  const btn = $('#friend-submit'); btn.disabled = true; friendMessage('');
  try {
    const snap = await getDocs(query(collection(db, 'users'), where('username', '==', name), limit(1)));
    if (snap.empty) return friendMessage(`Geen gebruiker "@${name}" gevonden. Check de spelling.`);
    const uid = snap.docs[0].id;
    S.names.set(uid, name);
    if (friendUids().includes(uid)) return friendMessage(`Je bent al bevriend met @${name}.`, 'ok');
    const theirs = S.incoming.find(r => r.from === uid);
    if (theirs) { await acceptRequest(theirs); $('#friend-input').value = ''; return; }
    if (S.outgoing.some(r => r.to === uid)) return friendMessage(`Je hebt @${name} al een verzoek gestuurd. Wachten maar!`, 'ok');
    await setDoc(doc(db, 'requests', S.me + '_' + uid), { from: S.me, to: uid, createdAt: serverTimestamp() });
    $('#friend-input').value = '';
    friendMessage(`Verzoek verstuurd naar @${name} ✔`, 'ok');
  } catch (err) {
    console.error(err);
    friendMessage('Versturen mislukt (' + (err.code || err.message) + ').');
  } finally { btn.disabled = false; }
}

async function acceptRequest(req) {
  const other = req.from;
  const members = [S.me, other].sort();
  const id = members.join('_');
  try {
    const b = writeBatch(db);
    if (!S.chats.has(id)) { b.set(doc(db, 'chats', id), { type: 'dm', members, createdAt: serverTimestamp() }); S.localAdds.add(id); }
    b.delete(doc(db, 'requests', req.id));
    await b.commit();
    await resolveNames([other]);
    toast(`Jij en @${nameOf(other)} zijn nu vrienden`, { kind: 'ok', title: 'Gelukt' });
    if (S.chats.has(id)) openChat(id); else S.pendingOpen = id;
  } catch (err) { console.error(err); toastErr('Accepteren mislukt (' + (err.code || err.message) + ').'); }
}
async function removeRequest(req) {
  try { await deleteDoc(doc(db, 'requests', req.id)); }
  catch (err) { console.error(err); toastErr('Dat lukte niet (' + (err.code || err.message) + ').'); }
}

function renderFriends() {
  const box = $('#friends-body'); if (!box) return;
  const parts = [];
  if (S.incoming.length) {
    parts.push(h('div', { class: 'section-title' }, `Verzoeken (${S.incoming.length})`));
    S.incoming.forEach(r => parts.push(h('div', { class: 'item', style: { cursor: 'default' } },
      userAvatar(r.from),
      h('div', { class: 'meta' }, h('div', { class: 'name' }, '@', nameEl(r.from)), h('div', { class: 'preview' }, 'wil je vriend zijn')),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary small', onClick: () => acceptRequest(r) }, 'Accepteren'),
        h('button', { type: 'button', class: 'btn small', onClick: () => removeRequest(r), 'aria-label': 'Weigeren' }, '✕')))));
  }
  if (S.outgoing.length) {
    parts.push(h('div', { class: 'section-title' }, 'Wacht op antwoord'));
    S.outgoing.forEach(r => parts.push(h('div', { class: 'item', style: { cursor: 'default' } },
      userAvatar(r.to),
      h('div', { class: 'meta' }, h('div', { class: 'name' }, '@', nameEl(r.to)), h('div', { class: 'preview' }, 'verzoek verstuurd')),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn small', onClick: () => removeRequest(r) }, 'Annuleren')))));
  }
  const friends = friendChats().map(c => ({ chat: c, uid: otherUid(c) }))
    .sort((a, b) => nameOf(a.uid).localeCompare(nameOf(b.uid)));
  parts.push(h('div', { class: 'section-title' }, `Mijn vrienden (${friends.length})`));
  if (!friends.length) parts.push(h('div', { class: 'empty-hint' }, 'Nog geen vrienden. Typ hierboven de gebruikersnaam van iemand om een verzoek te sturen.'));
  friends.forEach(({ chat, uid }) => parts.push(h('button', { type: 'button', class: 'item', onClick: () => openChat(chat.id) },
    userAvatar(uid),
    h('div', { class: 'meta' }, h('div', { class: 'name' }, '@', nameEl(uid)), h('div', { class: 'preview' }, 'Stuur een bericht')))));
  box.replaceChildren(...parts);
}

// ═════════════════════════════════════════════════════════════════════════════
//  Pop-ups
// ═════════════════════════════════════════════════════════════════════════════
function openModal({ title, content, actions = [], onClose }) {
  const overlay = h('div', { class: 'modal-overlay', onMousedown: e => { if (e.target === overlay) close(); } });
  function close() {
    overlay.remove();
    if (S.repaintModal === repaint) S.repaintModal = null;
    if (onClose) onClose();
  }
  let repaint = null;
  const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('h3', {}, title), content,
    actions.length ? h('div', { class: 'modal-actions' }, actions.map(a =>
      h('button', { type: 'button', class: 'btn ' + (a.kind || ''), onClick: () => a.onClick ? a.onClick(close) : close() }, a.label))) : null);
  overlay.append(box);
  $('#modal-root').append(overlay);
  const first = box.querySelector('input,textarea,button'); if (first) setTimeout(() => first.focus(), 30);
  return { close, setRepaint: fn => { repaint = fn; S.repaintModal = fn; } };
}
function closeTopModal() { const all = document.querySelectorAll('.modal-overlay'); if (all.length) { all[all.length - 1].remove(); S.repaintModal = null; return true; } return false; }

// ── Nieuwe groep ────────────────────────────────────────────────────────────
function openNewGroup() {
  const nameInput = h('input', { class: 'input', placeholder: 'Naam van de groep', maxlength: 40, 'aria-label': 'Groepsnaam' });
  const picks = new Set();
  const list = h('div', { class: 'mini-list' });
  const paint = () => {
    const fr = friendUids().sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    list.replaceChildren(...(fr.length ? fr.map(uid => h('label', { class: 'pick' },
      h('input', { type: 'checkbox', checked: picks.has(uid), onChange: e => e.target.checked ? picks.add(uid) : picks.delete(uid) }),
      userAvatar(uid, 'sm'), h('span', { class: 'nm' }, '@', nameEl(uid))))
      : [h('div', { class: 'empty-hint' }, 'Je hebt nog geen vrienden om toe te voegen. Voeg eerst vrienden toe via het tabblad "Vrienden".')]));
  };
  paint();
  const content = h('div', {}, h('label', { class: 'field' }, h('span', {}, 'Groepsnaam'), nameInput),
    h('div', { class: 'sub-title' }, 'Kies vrienden'), list);
  const modal = openModal({
    title: 'Nieuwe groep', content,
    actions: [
      { label: 'Annuleren' },
      { label: 'Groep maken', kind: 'primary', onClick: async close => {
        const name = nameInput.value.trim();
        if (!name) return toastErr('Geef de groep een naam.');
        if (!picks.size) return toastErr('Kies minstens één vriend.');
        if (picks.size + 1 > SETTINGS.maxGroupMembers) return toastErr(`Maximaal ${SETTINGS.maxGroupMembers} leden.`);
        try {
          const ref = await addDoc(collection(db, 'chats'), {
            type: 'group', name, members: [S.me, ...picks], createdBy: S.me, createdAt: serverTimestamp()
          });
          S.localAdds.add(ref.id);
          close(); setTab('chats');
          if (S.chats.has(ref.id)) openChat(ref.id); else S.pendingOpen = ref.id;
        } catch (err) { console.error(err); toastErr('Groep maken mislukt (' + (err.code || err.message) + ').'); }
      } }
    ]
  });
  modal.setRepaint(paint);
}

// ── Groepsinfo (leden, toevoegen, verlaten) ─────────────────────────────────
function openGroupInfo(chatId) {
  const first = S.chats.get(chatId);
  if (!first || first.type !== 'group') return;
  const nameInput = h('input', { class: 'input', maxlength: 40, value: first.name, 'aria-label': 'Groepsnaam' });
  const members = h('div', { class: 'mini-list' });
  const addList = h('div', { class: 'mini-list' });
  const body = h('div', {},
    h('div', { class: 'row' }, nameInput,
      h('button', { type: 'button', class: 'btn soft', onClick: async () => {
        const name = nameInput.value.trim(); if (!name) return toastErr('De naam mag niet leeg zijn.');
        try { await updateDoc(doc(db, 'chats', chatId), { name }); toast('Naam opgeslagen', { kind: 'ok' }); }
        catch (e) { toastErr('Opslaan mislukt (' + (e.code || e.message) + ').'); }
      } }, 'Opslaan')),
    h('div', { class: 'sub-title', id: 'gi-count' }), members,
    h('div', { class: 'sub-title' }, 'Vrienden toevoegen'), addList);

  const paint = () => {
    const c = S.chats.get(chatId); if (!c) { modal.close(); return; }
    body.querySelector('#gi-count').textContent = `Leden (${c.members.length})`;
    members.replaceChildren(...c.members.map(uid => h('div', { class: 'pick', style: { cursor: 'default' } },
      userAvatar(uid, 'sm'),
      h('span', { class: 'nm' }, '@', nameEl(uid), uid === S.me ? ' (jij)' : ''),
      uid === c.createdBy ? h('span', { class: 'tag' }, 'maker') : null,
      (c.createdBy === S.me && uid !== S.me)
        ? h('button', { type: 'button', class: 'btn small danger', onClick: async () => {
            if (!confirm(`@${nameOf(uid)} uit de groep verwijderen?`)) return;
            try { await updateDoc(doc(db, 'chats', chatId), { members: c.members.filter(u => u !== uid) }); }
            catch (e) { toastErr('Verwijderen mislukt (' + (e.code || e.message) + ').'); }
          } }, 'Verwijder') : null)));
    const candidates = friendUids().filter(u => !c.members.includes(u)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    addList.replaceChildren(...(candidates.length ? candidates.map(uid => h('div', { class: 'pick', style: { cursor: 'default' } },
      userAvatar(uid, 'sm'), h('span', { class: 'nm' }, '@', nameEl(uid)),
      h('button', { type: 'button', class: 'btn small soft', onClick: async () => {
        if (c.members.length + 1 > SETTINGS.maxGroupMembers) return toastErr(`Maximaal ${SETTINGS.maxGroupMembers} leden.`);
        try { await updateDoc(doc(db, 'chats', chatId), { members: [...c.members, uid] }); }
        catch (e) { toastErr('Toevoegen mislukt (' + (e.code || e.message) + ').'); }
      } }, 'Toevoegen')))
      : [h('div', { class: 'empty-hint' }, 'Al je vrienden zitten al in deze groep.')]));
  };
  const modal = openModal({
    title: 'Groep', content: body,
    actions: [
      { label: 'Groep verlaten', kind: 'danger', onClick: async close => {
        if (!confirm('Weet je zeker dat je deze groep wilt verlaten?')) return;
        const c = S.chats.get(chatId); if (!c) return close();
        try { await updateDoc(doc(db, 'chats', chatId), { members: c.members.filter(u => u !== S.me) }); close(); }
        catch (e) { toastErr('Verlaten mislukt (' + (e.code || e.message) + ').'); }
      } },
      { label: 'Sluiten', kind: 'primary' }
    ]
  });
  modal.setRepaint(paint);
  paint();
}

// ── Instellingen ────────────────────────────────────────────────────────────
function openSettings() {
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', placeholder: 'Huidig wachtwoord' });
  const nw = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: 'Nieuw wachtwoord (min. 6 tekens)' });
  const note = h('p', { class: 'msg-line', hidden: true });
  const say = (t, k = 'error') => { note.hidden = !t; note.textContent = t; note.className = 'msg-line ' + k; };
  const canNotify = 'Notification' in window;
  const notifBtn = h('button', { type: 'button', class: 'btn soft', disabled: !canNotify || Notification.permission === 'granted',
    onClick: async () => { const r = await Notification.requestPermission(); notifBtn.disabled = r === 'granted'; notifBtn.textContent = r === 'granted' ? 'Meldingen staan aan ✔' : 'Meldingen geblokkeerd in je browser'; } },
    !canNotify ? 'Niet beschikbaar in deze browser' : Notification.permission === 'granted' ? 'Meldingen staan aan ✔' : 'Meldingen aanzetten');
  openModal({
    title: 'Instellingen',
    content: h('div', {},
      h('div', { class: 'row', style: { marginBottom: '6px' } }, avatar(S.myName), h('div', {}, h('b', {}, '@' + S.myName), h('div', { class: 'tiny muted' }, 'Zo vinden je vrienden je'))),
      h('div', { class: 'sub-title' }, 'Meldingen'),
      h('p', { class: 'tiny muted', style: { marginBottom: '8px' } }, 'Krijg een melding als er een bericht komt terwijl dit tabblad op de achtergrond staat.'),
      notifBtn,
      h('div', { class: 'sub-title' }, 'Wachtwoord wijzigen'),
      h('div', { class: 'field' }, cur), h('div', { class: 'field' }, nw),
      h('button', { type: 'button', class: 'btn soft', onClick: async e => {
        if (!cur.value || nw.value.length < 6) return say('Vul je huidige wachtwoord in en kies een nieuw van minstens 6 tekens.');
        e.target.disabled = true; say('');
        try {
          await reauthenticateWithCredential(auth.currentUser, EmailAuthProvider.credential(auth.currentUser.email, cur.value));
          await updatePassword(auth.currentUser, nw.value);
          cur.value = ''; nw.value = ''; say('Wachtwoord gewijzigd ✔', 'ok');
        } catch (err) { say(err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password' ? 'Je huidige wachtwoord klopt niet.' : authErrorText(err)); }
        finally { e.target.disabled = false; }
      } }, 'Wachtwoord opslaan'),
      note),
    actions: [
      { label: 'Uitloggen', kind: 'danger', onClick: close => { close(); signOut(auth); } },
      { label: 'Sluiten', kind: 'primary' }
    ]
  });
}

function renderUserBar() {
  $('#userbar').replaceChildren(
    avatar(S.myName, 'sm'),
    h('div', { class: 'who' }, h('b', {}, '@' + S.myName), h('span', {}, 'Ingelogd')),
    h('button', { type: 'button', class: 'icon-btn', onClick: openSettings, 'aria-label': 'Instellingen', title: 'Instellingen' }, '⚙️'));
}

// ═════════════════════════════════════════════════════════════════════════════
//  Gesprek openen
// ═════════════════════════════════════════════════════════════════════════════
function renderEmpty() {
  ui.msgs = ui.input = ui.send = ui.attach = ui.stagedBox = ui.bar = ui.fill = ui.head = ui.backBtn = null;
  $('#main').replaceChildren(h('div', { class: 'empty' },
    h('div', { class: 'big' }, '💬'), h('h2', {}, 'Kies een gesprek'),
    h('p', {}, 'Open een chat links, of voeg een vriend toe via het tabblad "Vrienden".')));
}

function openChat(id) {
  const chat = S.chats.get(id); if (!chat) return;
  if (S.current === id && ui.msgs) { ui.input?.focus(); document.body.classList.add('in-chat'); return; }
  if (S.msgUnsub) { S.msgUnsub(); S.msgUnsub = null; }
  clearStaged();
  S.current = id; S.msgLimit = SETTINGS.messagesPerPage; S.firstRender = true; S.loadingMore = false;
  document.body.classList.add('in-chat');
  if (narrow() && !(history.state && history.state.chat)) history.pushState({ chat: id }, '');
  buildChatShell(chat);
  subscribeMessages(id);
  markSeen(id);
  renderChatList();
  if (!coarse) ui.input.focus();
}
function closeChat() {
  if (S.msgUnsub) { S.msgUnsub(); S.msgUnsub = null; }
  clearStaged();
  S.current = null;
  document.body.classList.remove('in-chat');
  renderEmpty(); renderChatList();
}
window.addEventListener('popstate', () => { if (S.current && narrow()) closeChat(); });

function buildChatShell(chat) {
  const back = h('button', { type: 'button', class: 'icon-btn back-btn', 'aria-label': 'Terug',
    onClick: () => (history.state && history.state.chat) ? history.back() : closeChat() }, '←');
  ui.head = h('div', { class: 'chat-head' });
  ui.msgs = h('div', { class: 'msgs', role: 'log', 'aria-live': 'polite' });
  ui.stagedBox = h('div', { class: 'staged', hidden: true });
  ui.fill = h('i');
  ui.bar = h('div', { class: 'progress', hidden: true }, ui.fill);
  ui.input = h('textarea', { rows: 1, maxlength: 4000, placeholder: 'Typ een bericht…', 'aria-label': 'Bericht' });
  ui.send = h('button', { type: 'button', class: 'send', 'aria-label': 'Versturen', title: 'Versturen' }, '➤');
  ui.attach = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Bestand of plaatje bijvoegen', title: 'Bestand of plaatje bijvoegen',
    onClick: () => $('#file-input').click() }, '📎');

  ui.input.addEventListener('input', () => autosize(ui.input));
  ui.input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse) { e.preventDefault(); send(); }
  });
  ui.input.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files.map(f => (f.name && f.name !== 'image.png') ? f : new File([f], `plaatje-${Date.now()}.${(f.type.split('/')[1] || 'png')}`, { type: f.type })));
  });
  ui.send.addEventListener('click', send);

  $('#main').replaceChildren(
    ui.head, ui.msgs,
    h('div', { class: 'composer' }, ui.stagedBox, ui.bar, h('div', { class: 'inputbar' }, ui.attach, ui.input, ui.send)));
  renderChatHeader(back);
  ui.backBtn = back;
}
function renderChatHeader(back) {
  if (!ui.head || !S.current) return;
  const chat = S.chats.get(S.current); if (!chat) return;
  const group = chat.type === 'group';
  const sub = group ? chat.members.map(nameOf).slice(0, 4).join(', ') + (chat.members.length > 4 ? ` +${chat.members.length - 4}` : '') : 'Privégesprek';
  ui.head.replaceChildren(...[
    back || ui.backBtn || h('span'),
    group ? groupAvatar(chat.name, 'sm') : userAvatar(otherUid(chat), 'sm'),
    h('div', { class: 'meta' }, h('div', { class: 'title' }, group ? chat.name : '@' + nameOf(otherUid(chat))), h('div', { class: 'sub' }, sub)),
    group ? h('button', { type: 'button', class: 'icon-btn', onClick: () => openGroupInfo(chat.id), 'aria-label': 'Groepsinfo', title: 'Groepsinfo' }, 'ⓘ') : null
  ].filter(Boolean));
}
const autosize = t => { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 150) + 'px'; };

// ═════════════════════════════════════════════════════════════════════════════
//  Berichten
// ═════════════════════════════════════════════════════════════════════════════
function subscribeMessages(id) {
  const q = query(collection(db, 'chats', id, 'messages'), orderBy('createdAt', 'desc'), limit(S.msgLimit));
  S.msgUnsub = onSnapshot(q, snap => {
    if (S.current !== id) return;
    renderMessages(snap.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })).reverse());
    if (!document.hidden) markSeen(id);
  }, listenErr('de berichten'));
}

function renderMessages(msgs) {
  const box = ui.msgs; if (!box) return;
  const chat = S.chats.get(S.current); if (!chat) return;
  const wasBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  const oldH = box.scrollHeight, oldTop = box.scrollTop;
  const frag = document.createDocumentFragment();

  if (msgs.length >= S.msgLimit) {
    frag.append(h('button', { type: 'button', class: 'btn small more', onClick: () => {
      S.loadingMore = true; S.msgLimit += SETTINGS.messagesPerPage;
      if (S.msgUnsub) S.msgUnsub(); subscribeMessages(S.current);
    } }, 'Oudere berichten laden'));
  }
  if (!msgs.length) frag.append(h('div', { class: 'empty-hint', style: { margin: 'auto' } }, 'Nog geen berichten. Stuur de eerste! 👋'));

  const uids = [];
  let prev = null;
  for (const m of msgs) {
    const ms = tsMs(m.createdAt) || Date.now();
    uids.push(m.uid);
    if (!prev || !isSameDay(ms, prev.ms)) frag.append(h('div', { class: 'day' }, fmtDay(ms)));
    const own = m.uid === S.me;
    const head = !prev || prev.uid !== m.uid || !isSameDay(ms, prev.ms) || ms - prev.ms > 5 * 60000;

    const parts = [];
    if (head) parts.push(h('div', { class: 'head' }, own ? null : (chat.type === 'group' ? h('b', {}, nameEl(m.uid)) : null), h('time', {}, fmtTime(ms))));
    const f = m.file;
    if (f && safeUrl(f.url)) {
      if ((f.type || '').startsWith('image/')) {
        parts.push(h('img', { class: 'pic', src: f.url, alt: f.name || 'afbeelding', loading: 'lazy', onClick: () => openLightbox(f.url) }));
      } else {
        parts.push(h('a', { class: 'filecard', href: f.url, target: '_blank', rel: 'noopener noreferrer' },
          h('div', { class: 'ic' }, fileEmoji(f.type, f.name)),
          h('div', { class: 'fi' }, h('div', { class: 'fn' }, f.name || 'bestand'), h('div', { class: 'fs' }, fmtSize(f.size || 0))),
          h('div', { class: 'dl' }, '⬇')));
      }
    }
    if (m.text) parts.push(h('div', { class: 'bubble' }, linkify(m.text)));

    const row = h('div', { class: 'msg' + (own ? ' own' : ''), dataset: { id: m.id } },
      (!own && chat.type === 'group') ? (head ? userAvatar(m.uid, 'sm') : h('div', { class: 'spacer' })) : null,
      h('div', { class: 'col' }, parts),
      own ? h('button', { type: 'button', class: 'msg-del', title: 'Bericht verwijderen', 'aria-label': 'Bericht verwijderen',
        onClick: async () => {
          if (!confirm('Dit bericht verwijderen voor iedereen?')) return;
          try { await deleteDoc(doc(db, 'chats', S.current, 'messages', m.id)); }
          catch (e) { toastErr('Verwijderen mislukt (' + (e.code || e.message) + ').'); }
        } }, '🗑') : null);
    frag.append(row);
    prev = { uid: m.uid, ms };
  }
  box.replaceChildren(frag);
  resolveNames(uids);

  if (S.loadingMore) { box.scrollTop = box.scrollHeight - oldH + oldTop; S.loadingMore = false; }
  else if (S.firstRender || S.forceBottom || wasBottom) { box.scrollTop = box.scrollHeight; }
  S.firstRender = false; S.forceBottom = false;
}

function openLightbox(url) {
  $('#lightbox-img').src = url;
  $('#lightbox-open').href = url;
  $('#lightbox').hidden = false;
}

// ═════════════════════════════════════════════════════════════════════════════
//  Bestanden klaarzetten en versturen
// ═════════════════════════════════════════════════════════════════════════════
function addFiles(list) {
  if (!S.current) return;
  for (const f of list) {
    if (!f.size) { toastErr(`"${f.name}" is leeg.`); continue; }
    if (f.size > MAX_BYTES) { toastErr(`"${f.name}" is te groot (${fmtSize(f.size)}). Maximaal ${SETTINGS.maxFileMB} MB.`); continue; }
    S.staged.push({ file: f, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : '' });
  }
  renderStaged();
  if (!coarse) ui.input?.focus();
}
function clearStaged() { S.staged.forEach(s => s.preview && URL.revokeObjectURL(s.preview)); S.staged = []; renderStaged(); }
function renderStaged() {
  const box = ui.stagedBox; if (!box) return;
  box.replaceChildren(...S.staged.map((s, i) => h('div', { class: 'chip' },
    s.preview ? h('img', { src: s.preview, alt: '' }) : h('div', { class: 'ic' }, fileEmoji(s.file.type, s.file.name)),
    h('div', {}, h('div', { class: 'nm' }, s.file.name), h('div', { class: 'sz' }, fmtSize(s.file.size))),
    h('button', { type: 'button', class: 'x', 'aria-label': 'Verwijderen', onClick: () => {
      if (S.sending) return;
      if (s.preview) URL.revokeObjectURL(s.preview);
      S.staged.splice(i, 1); renderStaged();
    } }, '✕'))));
  box.hidden = S.staged.length === 0;
}
function setProgress(p) {
  if (!ui.bar) return;
  ui.bar.hidden = p == null;
  if (ui.fill) ui.fill.style.width = Math.round((p || 0) * 100) + '%';
}
function setBusy(b) { if (ui.send) ui.send.disabled = b; if (ui.attach) ui.attach.disabled = b; }

async function postMessage(chatId, { text, file }) {
  const data = { uid: S.me, createdAt: serverTimestamp() };
  if (text) data.text = text;
  if (file) data.file = file;
  const preview = text ? text.slice(0, 100) : (file.type || '').startsWith('image/') ? '📷 Afbeelding' : '📎 ' + file.name;
  const b = writeBatch(db);
  b.set(doc(collection(db, 'chats', chatId, 'messages')), data);
  b.update(doc(db, 'chats', chatId), { lastMessage: { uid: S.me, text: preview, at: serverTimestamp() } });
  await b.commit();
}

async function send() {
  if (S.sending || !S.current || !ui.input) return;
  const chatId = S.current;
  const text = ui.input.value.trim();
  const items = S.staged.slice();
  if (!text && !items.length) return;
  if (items.length && !cloudinaryReady()) return toastErr('Bestanden versturen is nog niet ingesteld. Vul Cloudinary in js/config.js in (README stap 4).');

  S.sending = true; setBusy(true); S.forceBottom = true;
  ui.input.value = ''; autosize(ui.input);
  let sent = 0;
  try {
    if (!items.length) await postMessage(chatId, { text });
    else {
      for (let i = 0; i < items.length; i++) {
        const file = await shrinkImage(items[i].file);
        const meta = await uploadFile(file, p => setProgress((i + p) / items.length));
        await postMessage(chatId, { file: meta, ...(i === 0 && text ? { text } : {}) });
        sent++;
        const done = S.staged.indexOf(items[i]);
        if (done >= 0) { if (items[i].preview) URL.revokeObjectURL(items[i].preview); S.staged.splice(done, 1); }
        renderStaged();
      }
    }
  } catch (e) {
    console.error(e);
    if (!sent && text && ui.input && !ui.input.value) { ui.input.value = text; autosize(ui.input); }
    toastErr(items.length ? uploadErrorText(e) : 'Versturen mislukt (' + (e.code || e.message) + ').');
  } finally {
    S.sending = false; setProgress(null); setBusy(false);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
//  Bedrading van de vaste elementen
// ═════════════════════════════════════════════════════════════════════════════
function wireStatic() {
  $('#mode-login').onclick = () => setAuthMode('login');
  $('#mode-signup').onclick = () => setAuthMode('signup');
  $('#auth-form').addEventListener('submit', submitAuth);
  $('#tab-chats').onclick = () => setTab('chats');
  $('#tab-friends').onclick = () => setTab('friends');
  $('#btn-settings').onclick = openSettings;
  $('#btn-new-group').onclick = openNewGroup;
  $('#friend-form').addEventListener('submit', addFriend);
  $('#friend-input').addEventListener('input', () => friendMessage(''));
  $('#lightbox').onclick = () => { $('#lightbox').hidden = true; };
  $('#lightbox-open').onclick = e => e.stopPropagation();

  $('#file-input').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('#lightbox').hidden) { $('#lightbox').hidden = true; return; }
    closeTopModal();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.current) markSeen(S.current); });
  window.addEventListener('focus', () => { if (S.current) markSeen(S.current); });

  // Slepen en loslaten
  const main = $('#main');
  let depth = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  main.addEventListener('dragenter', e => { if (S.current && hasFiles(e)) { e.preventDefault(); depth++; main.classList.add('dragging'); } });
  main.addEventListener('dragover', e => { if (S.current && hasFiles(e)) e.preventDefault(); });
  main.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) main.classList.remove('dragging'); });
  main.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; main.classList.remove('dragging');
    if (S.current) addFiles([...e.dataTransfer.files]);
  });
  // voorkom dat de browser een losgelaten bestand opent
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', e => { if (hasFiles(e)) e.preventDefault(); });
  setAuthMode('login');
}

boot();
