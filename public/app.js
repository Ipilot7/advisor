const view = document.querySelector('#view');
const nav = document.querySelector('#nav');
const topActions = document.querySelector('#top-actions');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const format = new Intl.NumberFormat('ru');
const colors = ['#42836a', '#81ad94', '#b0caba', '#d8e6dc', '#dfb77d', '#e7d8bd', '#a89bb9'];
let state = { role: null, sectors: [], topics: [] };
let complaints = [];
let loadError = '';
let ready = false;
let sectorFilter = '';
let topicFilter = '';
let notice = '';
let period = 'all';

async function api(path, payload) {
  const response = await fetch('/api/' + path, payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw new Error(data?.error || 'Не удалось выполнить запрос. Попробуйте позже.');
  return data;
}

const links = {
  home: ['◫', 'Главная'], analytics: ['◫', 'Аналитика'], registry: ['☷', 'Реестр обращений'],
  catalog: ['≡', 'Справочники'],
  users: ['◉', 'Предприниматели'],
  submit: ['＋', 'Подать обращение'], mine: ['☷', 'Мои обращения'],
  account: ['◇', 'Настройки аккаунта'],
  login: ['↗', 'Вход'], admin: ['◇', 'Вход администратора'], register: ['＋', 'Регистрация']
};

function render() {
  const role = state.role;
  const pages = role === 'admin' ? ['analytics', 'registry', 'users', 'catalog'] : role === 'business' ? ['submit', 'mine', 'account'] : ['home', 'submit', 'admin'];
  const requested = location.hash.slice(1);
  const page = pages.includes(requested) || (!role && ['login', 'register'].includes(requested)) ? requested : pages[0];
  nav.innerHTML = pages.map(key => `<a href="#${key}" ${page === key ? 'aria-current="page"' : ''}><span aria-hidden="true">${links[key][0]}</span>${links[key][1]}</a>`).join('');
  document.querySelector('#page-label').textContent = links[page][1];
  topActions.innerHTML = role
    ? `<span class="account">${escapeHtml(role === 'admin' ? 'Администратор' : state.profile?.organization)}</span><button class="button secondary" id="logout">Выйти</button>`
    : '<a class="button secondary" href="#login">Войти</a><a class="button primary" href="#register">Регистрация</a>';
  document.querySelector('#logout')?.addEventListener('click', async () => {
    try {
      await api('logout', {});
      history.replaceState(null, '', location.pathname);
      sectorFilter = ''; topicFilter = ''; period = 'all';
      await refresh();
    }
    catch (error) { showError(error.message); }
  });
  if (loadError && role && ['analytics', 'registry', 'mine'].includes(page)) {
    view.innerHTML = `<p class="error">${escapeHtml(loadError)}</p><button class="button secondary" id="retry">Повторить</button>`;
    document.querySelector('#retry').onclick = refresh;
    return;
  }
  if (page === 'home') {
    view.innerHTML = `
      <section class="home-hero" aria-labelledby="home-title">
        <div>
          <h1 id="home-title">Расскажите, с какими трудностями вы сталкиваетесь при ведении бизнеса, и поделитесь своими предложениями по дальнейшему улучшению деловой среды в Узбекистане.</h1>
          <p>Опишите проблему, с которой столкнулась ваша компания, и отправьте обращение на рассмотрение. К отправленным обращениям можно вернуться в личном кабинете.</p>
          <div class="form-actions">
            <a class="button primary" href="#register">Создать кабинет и подать обращение</a>
            <a class="button secondary" href="#login">Войти в кабинет</a>
          </div>
        </div>
        <aside class="home-example" aria-labelledby="example-title">
          <h2 id="example-title">С чем можно обратиться</h2>
          <ul>
            <li>Задерживается выдача разрешения</li>
            <li>Возникли сложности с налоговой отчётностью</li>
            <li>Груз задержался на таможне</li>
            <li>Возникли трудности с подключением к электросети</li>
          </ul>
        </aside>
      </section>
      <section class="home-guide" aria-labelledby="guide-title">
        <h2 id="guide-title">Как подать обращение</h2>
        <ol class="home-steps">
          <li class="panel">
            <h3>Создайте кабинет</h3>
            <p>Подготовьте номер телефона, ИНН и название организации. Укажите фамилию и придумайте пароль.</p>
          </li>
          <li class="panel">
            <h3>Опишите проблему</h3>
            <p>Выберите отрасль и категорию. Укажите, что произошло и как это повлияло на работу компании.</p>
          </li>
          <li class="panel">
            <h3>Отправьте обращение</h3>
            <p>После отправки вы увидите номер обращения. Его можно найти в разделе «Мои обращения».</p>
          </li>
        </ol>
      </section>
      <section class="home-guide" aria-labelledby="writing-title">
        <h2 id="writing-title">Что написать в обращении</h2>
        <div class="home-writing panel">
          <ul>
            <li><strong>Что и когда произошло.</strong> Укажите дату, место и организацию, с которой возникла проблема.</li>
            <li><strong>Как это повлияло на работу.</strong> Например, пришлось перенести открытие или отложить поставку.</li>
            <li><strong>Что вы уже сделали.</strong> Если обращались раньше, укажите дату, номер запроса и полученный ответ.</li>
            <li><strong>Какой результат вам нужен.</strong> Например, узнать причину задержки или уточнить, какие документы нужны.</li>
          </ul>
          <div class="home-sample">
            <h3>Пример обращения</h3>
            <p><strong>Задержка подключения магазина к электросети</strong></p>
            <p>12 мая мы подали заявку на подключение магазина к электросети. К 5 июня дату подключения ещё не сообщили. Из-за этого пришлось перенести открытие. Просим уточнить, на каком этапе заявка и нужны ли от нас дополнительные документы.</p>
          </div>
        </div>
      </section>
      <section class="home-guide" aria-labelledby="faq-title">
        <h2 id="faq-title">Частые вопросы</h2>
        <div class="home-faq panel">
          <details>
            <summary>Можно ли подать обращение без регистрации?</summary>
            <p>Для отправки нужен кабинет предпринимателя. Подготовьте номер телефона, ИНН, название организации и фамилию. Для пароля нужно не менее 12 символов.</p>
          </details>
          <details>
            <summary>Что делать, если подходящей категории нет?</summary>
            <p>Воспользуйтесь поиском по категориям в форме. Если точного совпадения нет, выберите «Другое», если этот вариант есть в списке, и поясните ситуацию в описании.</p>
          </details>
          <details>
            <summary>Где найти отправленное обращение?</summary>
            <p>Войдите по номеру телефона и паролю и откройте раздел «Мои обращения». Там доступны номер, дата отправки и текст обращения.</p>
          </details>
          <details>
            <summary>Можно ли прикрепить документы?</summary>
            <p>Форма принимает текст. Если документ важен для понимания проблемы, укажите в описании его название, номер и дату.</p>
          </details>
        </div>
      </section>
      <section class="home-guide home-next panel" aria-labelledby="next-title">
        <div>
          <h2 id="next-title">Готовы описать проблему?</h2>
          <p>После регистрации сразу откроется форма обращения.</p>
        </div>
        <a class="button primary" href="#register">Создать кабинет</a>
      </section>`;
    return;
  }
  if (page === 'analytics') return analytics(complaints);
  if (page === 'catalog') return renderCatalog();
  if (page === 'users') return renderUsers();
  if (page === 'account') return renderAccount();
  if (page === 'registry' || page === 'mine') {
    view.innerHTML = heading(links[page][1], page === 'mine' ? 'Ваши отправленные обращения' : 'Все обращения предпринимателей') +
      `<section class="panel registry">${filters(false)}${table(filtered(complaints), page === 'registry')}</section>`;
    bindFilters(); bindDetails(complaints); return;
  }
  if (page === 'submit' && !role) {
    view.innerHTML = heading('Подать обращение', 'Расскажите, с какой проблемой столкнулся ваш бизнес.') +
      '<section class="panel form-card"><h2>Войдите в кабинет предпринимателя</h2><p class="muted">Для подачи обращения нужна учётная запись.</p><div class="form-actions"><a class="button primary" href="#register">Зарегистрироваться</a><a class="button secondary" href="#login">Войти</a></div></section>';
    return;
  }
  renderForm(page);
}

async function renderUsers() {
  view.innerHTML = heading('Предприниматели', 'Регистрационные данные и количество поданных обращений.') +
    '<section class="panel registry"><p class="empty users-empty" role="status">Загружаем список…</p></section>';
  const panel = view.querySelector('.registry');
  try {
    const users = await api('users');
    if (!panel.isConnected) return;
    if (!users.length) {
      panel.querySelector('p').textContent = 'Предприниматели пока не зарегистрированы.';
      return;
    }
    panel.innerHTML = `<div class="filters"><label class="user-search">Поиск
      <input type="search" placeholder="Фамилия, организация, телефон или ИНН"></label></div>
      <div class="table-scroll"><table><thead><tr><th>Фамилия</th><th>Организация</th>
      <th>Телефон</th><th>ИНН</th><th>Обращения</th></tr></thead><tbody></tbody></table></div>
      <p class="empty users-empty" role="status" hidden>Никого не нашли по этому запросу.</p>`;
    const input = panel.querySelector('input');
    const body = panel.querySelector('tbody');
    const empty = panel.querySelector('.users-empty');
    const searchKey = value => value.toLocaleLowerCase('ru');
    function update() {
      const query = searchKey(input.value.trim());
      const phoneQuery = /^[+\d\s()-]+$/.test(query) ? query.replace(/\D/g, '') : '';
      const matches = users.filter(user => [user.surname, user.organization, user.phone, user.inn]
        .some(value => searchKey(value).includes(query)) || (phoneQuery && user.phone.includes(phoneQuery)));
      body.innerHTML = matches.map(user => `<tr><td>${escapeHtml(user.surname)}</td>
        <td>${escapeHtml(user.organization)}</td><td>${escapeHtml(user.phone)}</td>
        <td>${escapeHtml(user.inn)}</td><td>${format.format(user.complaint_count)}</td></tr>`).join('');
      empty.hidden = matches.length > 0;
    }
    input.addEventListener('input', update);
    update();
  } catch (error) {
    if (!panel.isConnected) return;
    const message = panel.querySelector('p');
    message.textContent = error.message;
    const retry = document.createElement('button');
    retry.className = 'button secondary';
    retry.textContent = 'Повторить';
    retry.onclick = renderUsers;
    message.after(retry);
  }
}

function renderCatalog() {
  const titles = { sectors: 'Отрасли', topics: 'Категории проблем' };
  const items = (names, empty = 'Список пуст.') => names.map(name => `
    <li><span>${escapeHtml(name)}</span><div class="catalog-actions">
      <button class="button secondary" type="button" data-action="rename" data-name="${escapeHtml(name)}">Изменить</button>
      <button class="button secondary danger" type="button" data-action="delete" data-name="${escapeHtml(name)}">Удалить</button>
    </div></li>`).join('') || `<li class="muted">${empty}</li>`;
  view.innerHTML = heading('Справочники', 'Управляйте отраслями и категориями обращений.') +
    `<div class="catalog-grid">${Object.entries(titles).map(([kind, title]) => `
      <section class="panel form-card catalog-card">
        <div class="catalog-heading"><h2>${title}</h2><span class="catalog-count"></span></div>
        <form data-kind="${kind}" class="catalog-form">
          <label>Название<input name="name" required maxlength="100"></label>
          <button class="button primary" type="submit">Добавить</button>
          <button class="button secondary" type="button" data-cancel hidden>Отмена</button>
        </form>
        <p class="catalog-status" role="status"></p>
        <label>Поиск по справочнику<input class="catalog-search" type="search"
          placeholder="${kind === 'sectors' ? 'Название или код ОКЭД' : 'Название категории'}"></label>
        <ul class="catalog-list"></ul>
      </section>`).join('')}</div>`;
  for (const form of view.querySelectorAll('.catalog-form')) {
    const kind = form.dataset.kind;
    const input = form.elements.name;
    const button = form.querySelector('[type=submit]');
    const cancel = form.querySelector('[data-cancel]');
    const status = form.nextElementSibling;
    const card = form.closest('.catalog-card');
    const search = card.querySelector('.catalog-search');
    const list = card.querySelector('.catalog-list');
    const count = card.querySelector('.catalog-count');

    function updateList() {
      const matches = matchingNames(state[kind], search.value);
      list.innerHTML = items(matches, search.value.trim() ? 'По вашему запросу ничего не найдено.' : 'Список пуст.');
      count.textContent = search.value.trim() ? `${matches.length} из ${state[kind].length}` : format.format(state[kind].length);
    }

    search.addEventListener('input', updateList);
    updateList();
    let editing = '';
    let busy = false;

    function setEditing(name) {
      editing = name;
      input.value = name;
      button.textContent = name ? 'Сохранить' : 'Добавить';
      cancel.hidden = !name;
      input.focus();
    }

    async function save(action, current, name) {
      if (busy) return;
      busy = true;
      for (const control of form.elements) control.disabled = true;
      status.textContent = '';
      try {
        const result = await api('catalog', { kind, action, current, name });
        state[kind] = result.names;
        updateList();
        if (action !== 'create') {
          const field = kind === 'sectors' ? 'sector' : 'topic';
          if (action === 'rename') {
            for (const row of complaints) if (row[field] === current) row[field] = result.name;
          }
          const replacement = result.name || '';
          if (field === 'sector' && sectorFilter === current) sectorFilter = replacement;
          if (field === 'topic' && topicFilter === current) topicFilter = replacement;
        }
        if (action !== 'delete' || editing === current) setEditing('');
        status.className = 'catalog-status success';
        status.textContent = { create: 'Запись добавлена.', rename: 'Название сохранено.', delete: 'Запись удалена.' }[action];
      } catch (error) {
        status.className = 'catalog-status error';
        status.textContent = error.message;
      } finally {
        busy = false;
        for (const control of form.elements) control.disabled = false;
        input.focus();
      }
    }
    cancel.addEventListener('click', () => setEditing(''));
    form.addEventListener('submit', event => {
      event.preventDefault();
      save(editing ? 'rename' : 'create', editing, input.value);
    });
    list.addEventListener('click', event => {
      const action = event.target.closest('button[data-action]');
      if (!action || busy) return;
      const name = action.dataset.name;
      if (action.dataset.action === 'rename') {
        status.textContent = '';
        setEditing(name);
      } else if (window.confirm(`Удалить «${name}» из справочника?`)) {
        save('delete', name);
      }
    });
  }
}

function heading(title, subtitle, action = '', variant = '') {
  return `<div class="heading ${variant}"><div><h1>${title}</h1><p>${subtitle}</p></div>${action}</div>`;
}

function matchingNames(names, query) {
  const key = value => value.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е');
  const words = key(query).split(/\s+/);
  return names.filter(name => words.every(word => key(name).includes(word)));
}

function options(values, selected, placeholder) {
  return `<option value="">${placeholder}</option>` + values.map(value =>
    `<option ${value === selected ? 'selected' : ''}>${escapeHtml(value)}</option>`).join('');
}

function filters(dashboard) {
  return `<div class="filters">
    ${dashboard ? `<label><span>Период</span><select id="period"><option value="all">За всё время</option><option value="30" ${period === '30' ? 'selected' : ''}>Последние 30 дней</option><option value="7" ${period === '7' ? 'selected' : ''}>Последние 7 дней</option></select></label>` : ''}
    <label><span>Отрасль</span><select id="sector-filter">${options(state.sectors, sectorFilter, 'Все отрасли')}</select></label>
    <label><span>Категория</span><select id="topic-filter">${options(state.topics, topicFilter, 'Все категории')}</select></label></div>`;
}
function bindFilters() {
  for (const [id, update] of [
    ['period', value => period = value], ['sector-filter', value => sectorFilter = value],
    ['topic-filter', value => topicFilter = value]
  ]) {
    document.getElementById(id)?.addEventListener('change', event => {
      update(event.target.value); render(); document.getElementById(id)?.focus();
    });
  }
}
function timestamp(row) {
  return Date.parse(row.created_at.includes('T') ? row.created_at : row.created_at.replace(' ', 'T') + 'Z');
}
function filtered(rows, withPeriod = false) {
  return rows.filter(row => (!sectorFilter || row.sector === sectorFilter) && (!topicFilter || row.topic === topicFilter) &&
    (!withPeriod || period === 'all' || timestamp(row) >= Date.now() - Number(period) * 86400000));
}
function counts(rows, field) {
  const totals = new Map();
  for (const row of rows) totals.set(row[field], (totals.get(row[field]) || 0) + 1);
  return [...totals].sort((a, b) => b[1] - a[1]);
}

function analytics(rows) {
  const data = filtered(rows, true);
  const bySector = counts(data, 'sector'), byTopic = counts(data, 'topic');
  const metric = (symbol, label, value, detail, tone = '') => `<article class="panel metric"><span class="metric-icon ${tone}" aria-hidden="true">${symbol}</span><span class="metric-label">${label}</span><strong>${value}</strong><div class="muted">${escapeHtml(detail)}</div></article>`;
  const maximum = Math.max(bySector[0]?.[1] || 0, 1);
  let angle = 0;
  const segments = byTopic.map(([, count], index) => {
    const start = angle;
    angle += count / data.length * 360;
    return `${colors[index % colors.length]} ${start}deg ${angle}deg`;
  });
  view.innerHTML = heading('Аналитика обращений', 'Отрасли, категории проблем и последние обращения предпринимателей.',
    '<a class="button secondary" href="#registry">Реестр обращений →</a>', 'analytics-heading') +
    filters(true) + `<div class="metrics">
      ${metric('☷', 'Всего обращений', format.format(data.length), 'За выбранный период')}
      ${metric('▥', 'Отрасли', bySector.length, bySector[0]?.[0] ? 'Больше всего · ' + bySector[0][0] : 'За выбранный период', 'blue')}
      ${metric('◇', 'Категории проблем', byTopic.length, byTopic[0]?.[0] || 'За выбранный период', 'sand')}
      ${metric('↗', 'За последние 7 дней', data.filter(row => timestamp(row) >= Date.now() - 604800000).length, 'С учётом фильтров', 'lilac')}
    </div>
    <div class="charts">
      <section class="panel chart"><h2>Обращения по отраслям</h2><p class="muted">Количество обращений в каждой отрасли</p>
        <div class="bars">${bySector.map(([name, count]) => `<div class="bar-row"><span>${escapeHtml(name)}</span><div class="track"><div style="width:${count / maximum * 100}%"></div></div><strong>${count}</strong></div>`).join('') || '<p class="muted">За выбранный период обращений нет.</p>'}</div>
      </section>
      <section class="panel chart"><h2>Категории проблем</h2><p class="muted">Распределение по темам обращений</p>
        <div class="donut" style="background:${segments.length ? 'conic-gradient(' + segments.join(',') + ')' : '#e9eee9'}"><div><strong>${data.length}</strong><span>обращений</span></div></div>
        <div class="legend">${byTopic.map(([name, count], index) => `<div><i style="background:${colors[index % colors.length]}"></i><span>${escapeHtml(name)}</span><strong>${count} <small>· ${Math.round(count / data.length * 100)}%</small></strong></div>`).join('')}</div>
      </section>
    </div>
    <section class="panel recent"><div class="section-heading"><h2>Последние обращения</h2><a href="#registry">Все обращения →</a></div>${table(data.slice(0, 5), true)}</section>`;
  bindFilters(); bindDetails(data);
}

function table(rows, showOrg) {
  if (!rows.length) return '<p class="empty">Обращений пока нет.</p>';
  return `<div class="table-scroll"><table><thead><tr><th>Обращение</th><th>Отрасль</th><th>Категория</th><th>Дата</th></tr></thead><tbody>
    ${rows.map(row => `<tr><td><button class="text-button" data-id="${row.id}">${escapeHtml(row.title)}</button><small>№ ${row.id}${showOrg ? ' · ' + escapeHtml(row.organization) : ''}</small></td><td><span class="pill">${escapeHtml(row.sector)}</span></td><td>${escapeHtml(row.topic)}</td><td>${new Date(timestamp(row)).toLocaleDateString('ru', { timeZone: 'Asia/Tashkent' })}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function bindDetails(rows) {
  view.querySelectorAll('button[data-id]').forEach(button => button.addEventListener('click', () => {
    const row = rows.find(item => String(item.id) === button.dataset.id);
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-labelledby', 'detail-title');
    dialog.innerHTML = `<form method="dialog"><button class="button secondary close" aria-label="Закрыть">×</button></form>
      <p class="muted">Обращение № ${row.id}</p><h2 id="detail-title">${escapeHtml(row.title)}</h2>
      <p class="muted">${escapeHtml(row.sector)} · ${escapeHtml(row.topic)}</p><p class="description">${escapeHtml(row.description)}</p>`;
    document.body.append(dialog);
    dialog.addEventListener('close', () => { dialog.remove(); button.focus(); }, { once: true });
    dialog.showModal();
  }));
}

function renderAccount() {
  view.innerHTML = heading('Настройки аккаунта', 'При смене пароля сеансы на других устройствах завершатся.') +
    `<form class="panel form-card" id="password-form">
      <label>Текущий пароль<input type="password" name="password" required maxlength="128" autocomplete="current-password"></label>
      <label>Новый пароль<input type="password" name="newPassword" required minlength="12" maxlength="128" autocomplete="new-password"></label>
      <label>Повторите новый пароль<input type="password" name="confirmation" required minlength="12" maxlength="128" autocomplete="new-password"></label>
      <div class="form-actions"><button class="button primary" type="submit">Изменить пароль</button></div>
      <p id="password-status" class="catalog-status" role="status"></p>
    </form>`;
  const form = view.querySelector('#password-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const { password, newPassword, confirmation } = Object.fromEntries(new FormData(form));
    const button = form.querySelector('button');
    const status = form.querySelector('#password-status');
    button.disabled = true;
    try {
      if (newPassword !== confirmation) throw new Error('Новые пароли не совпадают.');
      await api('password', { password, newPassword });
      form.reset();
      status.className = 'catalog-status success';
      status.textContent = 'Пароль изменён.';
    } catch (error) {
      status.className = 'catalog-status error';
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

function renderForm(page) {
  const input = (label, name, attributes) => `<label>${label}<input name="${name}" required ${attributes}></label>`;
  const phone = input('Номер телефона', 'phone', 'type="tel" autocomplete="tel" placeholder="+998 90 123 45 67"');
  const register = page === 'register', submit = page === 'submit', admin = page === 'admin';
  let fields;
  if (submit) {
    const picker = (field, names, label, placeholder, searchPlaceholder) => `
      <div class="catalog-picker">
        <label>Поиск: ${label.toLowerCase()}<input type="search" data-picker="${field}" placeholder="${searchPlaceholder}"></label>
        <label>${label}<select name="${field}" required>${options(names, '', placeholder)}</select></label>
        <small class="muted" data-picker-status="${field}" role="status"></small>
      </div>`;
    fields = `<div class="form-grid">
      ${picker('sector', state.sectors, 'Отрасль', 'Выберите отрасль', 'Название или код ОКЭД')}
      ${picker('topic', state.topics, 'Категория проблемы', 'Выберите категорию', 'Например, налоги')}
      </div>
      ${input('Заголовок', 'title', 'minlength="4" maxlength="120" placeholder="Кратко опишите проблему"')}
      <label>Описание<textarea name="description" required minlength="10" maxlength="3000" rows="6" placeholder="Укажите, что произошло и как это повлияло на ваш бизнес"></textarea></label>`;
  } else {
    fields = `${admin ? '' : phone}${register ? input('ИНН', 'inn', 'inputmode="numeric" pattern="[0-9]{9,14}" maxlength="14"') +
      input('Название организации', 'organization', 'autocomplete="organization" maxlength="160"') +
      input('Фамилия', 'surname', 'autocomplete="family-name" maxlength="100"') : ''}
      ${input('Пароль', 'password', `type="password" maxlength="128" ${register ? 'minlength="12" autocomplete="new-password" placeholder="Не менее 12 символов"' : 'autocomplete="current-password"'}`)}`;
  }
  view.innerHTML = heading(links[page][1], submit ? 'Заполните форму, чтобы передать проблему на рассмотрение.' :
    register ? 'Создайте кабинет предпринимателя.' : admin ? 'Войдите для доступа к реальным обращениям.' : 'Войдите в кабинет предпринимателя.') +
    `<form class="panel form-card" id="action-form">${fields}<div class="form-actions"><button class="button primary" type="submit">${submit ? 'Отправить обращение' : register ? 'Создать аккаунт' : 'Войти'}</button>
    ${register ? '<a href="#login">Уже есть аккаунт?</a>' : page === 'login' ? '<a href="#register">Зарегистрироваться</a>' : ''}</div><p class="error" id="error" role="alert" hidden></p></form>`;
  const actionForm = document.querySelector('#action-form');
  for (const search of actionForm.querySelectorAll('[data-picker]')) {
    const field = search.dataset.picker;
    const select = actionForm.elements[field];
    const names = field === 'sector' ? state.sectors : state.topics;
    const placeholder = select.options[0].textContent;
    const status = actionForm.querySelector(`[data-picker-status="${field}"]`);
    search.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        select.focus();
      }
    });
    search.addEventListener('input', () => {
      const selected = select.value;
      const matches = matchingNames(names, search.value);
      const choices = selected && !matches.includes(selected) ? [selected, ...matches] : matches;
      select.innerHTML = options(choices, selected, placeholder);
      status.textContent = search.value.trim()
        ? matches.length ? `Найдено: ${format.format(matches.length)}` : 'Ничего не найдено.'
        : '';
    });
  }

  actionForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type=submit]');
    button.disabled = true;
    const body = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await api(submit ? 'complaints' : register ? 'register' : 'login', { ...body, admin });
      if (submit) notice = 'Обращение № ' + result.id + ' отправлено.';
      history.replaceState(null, '', submit ? '#mine' : admin ? '#analytics' : '#submit');
      sectorFilter = ''; topicFilter = ''; period = 'all';
      await refresh();
    } catch (error) { showError(error.message); }
    finally { button.disabled = false; }
  });
}

function showError(message) {
  let target = document.querySelector('#error');
  if (!target) {
    target = document.createElement('p');
    target.className = 'error';
    target.setAttribute('role', 'alert');
    view.prepend(target);
  }
  target.textContent = message;
  target.hidden = false;
}

async function refresh() {
  loadError = '';
  try {
    state = await api('session');
    ready = true;
    complaints = [];
    if (state.role) {
      try { complaints = await api('complaints'); }
      catch (error) { loadError = error.message; }
    }
    render();
    if (notice) {
      const status = document.createElement('p');
      status.className = 'success';
      status.setAttribute('role', 'status');
      status.textContent = notice;
      const title = view.querySelector('.heading');
      if (title) title.after(status);
      else view.prepend(status);
      notice = '';
    }
  } catch (error) {
    showError(error.message);
  }
}

window.addEventListener('hashchange', () => { if (ready) render(); });
refresh();
