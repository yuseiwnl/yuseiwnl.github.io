const hero = document.querySelector('.hero');

// The opening plays once per tab, and again after a reload.
function returning() {
  try {
    const [visit] = performance.getEntriesByType('navigation');
    return visit?.type !== 'reload' && sessionStorage.getItem('drawn') === '1';
  } catch {
    // The browser may block sessionStorage.
    return false;
  }
}
if (returning()) hero.classList.add('drawn');

// Modules don't load from file: pages. Those keep the still artwork.
if (location.protocol !== 'file:') {
  import('./landscape/scene.js')
    .then(({ createScene }) => createScene(hero))
    .catch(error => {
      hero.classList.add('drawn');
      console.warn('Using still artwork', error);
    });
} else {
  hero.classList.add('drawn');
}
