import { searchSpecies } from './api.js';
import { birdLink } from './station.js';

// The "Find a bird" box in the masthead of both pages: type a name, pick a bird, open its page.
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
    const found = await searchSpecies(q).catch(() => []);
    if (mine !== token) return;
    results.innerHTML = '';
    for (const s of found) {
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
    results.hidden = !found.length;
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    results.querySelector('a')?.click();
  });
  document.addEventListener('click', (e) => { if (!form.contains(e.target)) results.hidden = true; });
}
