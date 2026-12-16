// The hero mark (the wordmark on the orb), in two parts.
// Clicking it replays the hello ripple it gave on load. The ripple lives on
// .orb::before/::after (style.css); .replay drops the animation for a single
// style flush, and removing it starts the ripple over. Under reduced motion the
// ripple is animation: none anyway, so this is a no-op.
(function () {
  var mark = document.querySelector('.hero-mark');
  var orb = mark && mark.querySelector('.orb');
  if (!orb) return;
  mark.addEventListener('click', function (e) {
    if (!e.target.closest('.orb, .brand-mark')) return;
    orb.classList.add('replay');
    void orb.offsetWidth;
    orb.classList.remove('replay');
  });
})();

// On scroll the wordmark shrinks into the top left corner, where the nav's own
// fixed logo takes over. The scroll itself carries it up, so it can't jitter
// against the page; this only adds the sideways move and the shrink, timed to
// finish as it reaches the corner's height. Below the width where the corner
// has room, the nav logo is display: none (style.css) and the mark just scrolls
// away. Under reduced motion it does too, and the logo appears once it's gone.
(function () {
  var hero = document.querySelector('.hero-mark');
  var title = hero && hero.querySelector('.hero-title');
  var mark = title && title.querySelector('.brand-mark');
  var brand = document.querySelector('.nav-home .nav-brand');
  if (!mark || !brand) return;
  var still = window.matchMedia('(prefers-reduced-motion: reduce)');
  var queued = false;

  function update() {
    queued = false;
    var dock = 0;
    var docked = false;
    if (getComputedStyle(brand).display !== 'none') {
      var from = hero.getBoundingClientRect();
      var y = from.top + from.height / 2;
      var toY = brand.offsetTop + brand.offsetHeight / 2;
      if (still.matches) {
        docked = y < -mark.offsetHeight / 2;
      } else {
        var t = Math.min(1, Math.max(0, window.scrollY / (y + window.scrollY - toY)));
        dock = t * t * (3 - 2 * t);
        docked = t === 1;
        title.style.setProperty('--dock-x',
          brand.offsetLeft + brand.offsetWidth / 2 - (from.left + from.width / 2) + 'px');
        title.style.setProperty('--dock-scale', brand.offsetHeight / mark.offsetHeight);
      }
    }
    title.style.setProperty('--dock', dock);
    title.classList.toggle('docked', docked);
    brand.classList.toggle('docked', docked);
  }
  function queue() {
    if (!queued) { queued = true; requestAnimationFrame(update); }
  }

  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  window.addEventListener('load', queue);
  still.addEventListener('change', queue);
  update();

  // Already home: go back up, and the logo flies back to the orb.
  brand.addEventListener('click', function (e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
  });
})();
