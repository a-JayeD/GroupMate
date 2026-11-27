/**
 * My Groups: the logged-in student's active memberships (created, joined,
 * or added by a creator and linked through Student ID matching).
 */
import { api } from './api.js';
import { initPage } from './app.js';
import { groupCard } from './cards.js';
import { icon } from './icons.js';
import { $, emptyState, errorState, skeletonCards } from './ui.js';

const root = $('#groups-root');

async function load() {
  root.innerHTML = `<div class="grid-cards">${skeletonCards(3)}</div>`;
  try {
    const { groups } = await api.get('/api/my-groups');
    if (!groups.length) {
      root.innerHTML = emptyState({
        iconName: 'users',
        title: "You're not in a group yet",
        text: 'Explore groups that are recruiting for your course, or create your own and add the teammates you already have.',
        action: `<div class="cluster" style="justify-content:center">
            <a class="btn btn-primary" href="/dashboard">${icon('compass')}<span>Explore groups</span></a>
            <a class="btn btn-secondary" href="/create-group">${icon('plus')}<span>Create a group</span></a>
          </div>`,
      });
      return;
    }
    const active = groups.filter((g) => g.status === 'open');
    const archived = groups.filter((g) => g.status !== 'open');
    const section = (title, list) =>
      list.length
        ? `<section class="stack"><h2 class="section-title">${title}</h2><div class="grid-cards">${list.map((g) => groupCard(g, { variant: 'mine' })).join('')}</div></section>`
        : '';
    root.innerHTML = `<div class="stack-lg">${section('Recruiting', active)}${section('Archived or complete', archived)}</div>`;
  } catch (err) {
    root.innerHTML = errorState(err.message);
  }
}

root.addEventListener('click', (event) => {
  if (event.target.closest('[data-retry]')) load();
});

initPage({ page: 'groups' })
  .then(load)
  .catch((err) => {
    root.innerHTML = errorState(err.message);
  });
