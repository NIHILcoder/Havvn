import { GUEST_TOKEN_RE, ROOM_GUEST_PREFIX, type RoomGuestSnapshot } from '../shared/room-guest-access';

const en = {
  room: 'Guest room', role: 'Guest', readOnly: 'Guest · Read only', connecting: 'Opening the room…',
  unavailable: 'This invitation is unavailable. Ask the administrator for an active link.', offline: 'Reconnecting to the host…',
  files: 'Files', chat: 'Chat', noFiles: 'There are no files yet.', noChat: 'There are no messages yet.',
  send: 'Send', download: 'Download', message: 'Message', denied: 'Your access changed. Check the room again.',
  failed: 'The action failed. Try again in a moment.',
};
const ru: typeof en = {
  room: 'Гостевой доступ', role: 'Гость', readOnly: 'Гость · Только чтение', connecting: 'Открываем комнату…',
  unavailable: 'Приглашение недоступно. Запросите действующую ссылку у администратора.', offline: 'Восстанавливаем связь с владельцем…',
  files: 'Файлы', chat: 'Чат', noFiles: 'Файлов пока нет.', noChat: 'Сообщений пока нет.',
  send: 'Отправить', download: 'Скачать', message: 'Сообщение', denied: 'Ваши права изменились. Проверьте доступ к комнате.',
  failed: 'Действие не удалось. Попробуйте ещё раз через несколько секунд.',
};

const locale = navigator.language.toLowerCase().startsWith('ru') ? 'ru' : 'en';
const t = locale === 'ru' ? ru : en;
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const token = location.hash.slice(1);
const room = element('room');
const role = element('role');
const name = element('name');
const topic = element('topic');
const status = element('status');
const files = element('files');
const chat = element('chat');
const compose = element<HTMLFormElement>('compose');
const message = element<HTMLTextAreaElement>('message');
const send = element<HTMLButtonElement>('send');
const actionStatus = element('action');
let priorFiles = '';
let priorChat = '';
let refreshing = false;
let poll = 0;

document.documentElement.lang = locale;
name.textContent = t.room;
status.textContent = t.connecting;
element('files-title').textContent = t.files;
element('chat-title').textContent = t.chat;
element('message-label').textContent = t.message;
send.textContent = t.send;

function request(endpoint: string, options: RequestInit = {}) {
  return fetch(ROOM_GUEST_PREFIX + 'api/' + endpoint, { ...options, cache: 'no-store', credentials: 'omit', redirect: 'error',
    signal: AbortSignal.timeout(15_000), headers: { Authorization: 'Bearer ' + token, ...options.headers } });
}

function text<K extends keyof HTMLElementTagNameMap>(tag: K, value: string): HTMLElementTagNameMap[K] {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

function actionError(value: string) {
  actionStatus.hidden = !value;
  actionStatus.textContent = value;
}

async function download(file: RoomGuestSnapshot['files'][number], button: HTMLButtonElement) {
  button.disabled = true;
  actionError('');
  try {
    const response = await request('file/' + file.id, { method: 'POST' });
    if (!response.ok) { actionError(response.status === 403 ? t.denied : t.failed); await refresh(); return; }
    const { url } = await response.json() as { url: string };
    if (!/^\/room-guest\/api\/download\/[A-Za-z0-9_-]{43}$/.test(url)) throw Error('Invalid download URL');
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.rel = 'noreferrer';
    link.click();
  } catch { actionError(t.failed); }
  finally { button.disabled = false; }
}

const size = new Intl.NumberFormat(locale, { style: 'unit', unit: 'megabyte', unitDisplay: 'short', maximumFractionDigits: 1 });
const bytes = new Intl.NumberFormat(locale, { style: 'unit', unit: 'byte', unitDisplay: 'short' });
const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });

function render(snapshot: RoomGuestSnapshot) {
  name.textContent = snapshot.name || t.room;
  document.title = `${name.textContent} · Havvn`;
  topic.textContent = snapshot.topic;
  topic.hidden = !snapshot.topic;
  role.textContent = snapshot.permissions.chat || snapshot.permissions.download ? t.role : t.readOnly;
  role.hidden = false;
  compose.hidden = !snapshot.permissions.chat;
  if (compose.hidden) message.value = '';

  const nextFiles = JSON.stringify(snapshot.files);
  if (priorFiles !== nextFiles) {
    priorFiles = nextFiles;
    files.replaceChildren(...snapshot.files.map(file => {
      const item = document.createElement('li');
      const details = document.createElement('div');
      details.append(text('strong', file.name), text('small', file.size < 100_000 ? bytes.format(file.size) : size.format(file.size / 1_000_000)));
      item.append(details);
      if (file.available) {
        const button = text('button', t.download);
        button.setAttribute('aria-label', `${t.download} ${file.name}`);
        button.addEventListener('click', () => void download(file, button));
        item.append(button);
      }
      return item;
    }));
    if (!files.children.length) files.append(text('li', t.noFiles));
  }

  const nextChat = JSON.stringify(snapshot.chat);
  if (priorChat !== nextChat) {
    const atBottom = !priorChat || chat.scrollHeight - chat.clientHeight - chat.scrollTop < 24;
    priorChat = nextChat;
    chat.replaceChildren(...snapshot.chat.map(entry => {
      const item = document.createElement('li');
      const byline = document.createElement('div');
      byline.append(text('strong', entry.name), Number.isFinite(entry.at) ? text('time', time.format(entry.at)) : '');
      item.append(byline, text('p', entry.text));
      return item;
    }));
    if (!chat.children.length) chat.append(text('li', t.noChat));
    if (atBottom) requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
  }
  room.hidden = false;
  status.hidden = true;
}

function clearRoom(note: string) {
  name.textContent = t.room;
  document.title = 'Havvn';
  status.textContent = note;
  status.hidden = false;
  role.hidden = topic.hidden = room.hidden = true;
  files.replaceChildren(); chat.replaceChildren();
  priorFiles = priorChat = '';
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const response = await request('snapshot');
    if (response.status === 404) {
      clearInterval(poll);
      clearRoom(t.unavailable);
      message.value = '';
      return;
    }
    if (!response.ok) throw Error('Room unavailable');
    render(await response.json() as RoomGuestSnapshot);
  } catch { clearRoom(t.offline); }
  finally { refreshing = false; }
}

compose.addEventListener('submit', async event => {
  event.preventDefault();
  const body = message.value.trim();
  if (compose.hidden || send.disabled || !body) return;
  send.disabled = true;
  actionError('');
  try {
    const response = await request('chat', { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body });
    if (response.ok) message.value = '';
    else actionError(response.status === 403 ? t.denied : t.failed);
    await refresh();
  } catch { actionError(t.failed); }
  finally { send.disabled = false; }
});

if (GUEST_TOKEN_RE.test(token)) {
  poll = window.setInterval(() => void refresh(), 5000);
  void refresh();
} else clearRoom(t.unavailable);
