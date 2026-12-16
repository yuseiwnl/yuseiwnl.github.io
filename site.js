const hero = document.querySelector('.hero');

// Modules don't load from file: pages. Those keep the still artwork.
if (location.protocol !== 'file:') {
  import('./landscape/scene.js')
    .then(({ createScene }) => createScene(hero))
    .catch(error => console.warn('Using still artwork', error));
}
