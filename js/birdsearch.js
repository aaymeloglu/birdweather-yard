import { searchSpecies } from './api.js';
import { birdLink } from './station.js';

// The bird search on the bird page and beside the station chooser: type a name, pick a bird, open its page.
export function setupBirdSearch() {
  const form = document.getElementById('bird-search');
  const input = document.getElementById('bird-search-input');
  const results = document.getElementById('bird-search-results');
  let token = 0;
  let timer;
  const run = async () => {
    const q = input.value.trim();
    const mine = ++token;
    if (q.length < 2) { results.hidden = true; return; }
    const found = await searchSpecies(q).catch(() => null);
    if (mine !== token) return;
    results.innerHTML = '';
    for (const s of found || []) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = birdLink(s.id);
      a.textContent = s.commonName;
      const sci = document.createElement('span');
      sci.className = 'sci-small';
      sci.textContent = s.scientificName;
      a.append(' ', sci);
      li.appendChild(a);
      results.appendChild(li);
    }
    if (!found?.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = found ? 'No birds by that name.' : "The search didn't load. Try again.";
      results.appendChild(li);
    }
    results.hidden = false;
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearTimeout(timer);
    await run();
    results.querySelector('a')?.click();
  });
  document.addEventListener('click', (e) => { if (!form.contains(e.target)) results.hidden = true; });
}
