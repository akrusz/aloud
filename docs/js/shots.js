/* Screenshot carousel. Owns the <img> src: which shot (the arrows) crossed with
   which theme (theme.js, which fires 'aloud:theme' whenever it changes).

   Where you are: a dot per shot under the picture, for the eye (aria-hidden,
   and a click on one jumps there, no tab stops), and "2 of 4" ahead of the
   caption for a screen reader, which reads the caption out as it changes.

   Progressive enhancement: the HTML ships one real <img> already pointing at
   the light Easy Setup shot, and the arrows/caption stay hidden until this
   runs, so no-JS gets a picture rather than an empty frame. */
(function() {
  var SHOTS = [
    {
      light: 'assets/aloud-easy-light.webp',
      dark: 'assets/aloud-easy-dark.webp',
      caption: 'easy setup: pick one and begin',
      alt: "aloud's easy setup screen: six presets to pick from, the timer and voice, and a begin button"
    },
    {
      light: 'assets/aloud-session-light.webp',
      dark: 'assets/aloud-session-dark.webp',
      caption: 'an exploration session',
      alt: "an exploration session in aloud: what the meditator said and the facilitator's short questions"
    },
    {
      light: 'assets/aloud-screen-light.webp',
      dark: 'assets/aloud-screen-dark.webp',
      caption: 'make your own: the full setup',
      alt: "aloud's full setup screen: the three modes, an optional intention, and the focuses and vibes to mix and match"
    },
    {
      // Gazing turns the app dark in either theme, so one picture serves both.
      light: 'assets/aloud-kasina-dark.webp',
      dark: 'assets/aloud-kasina-dark.webp',
      caption: 'cozy embers, if you prefer eyes open',
      alt: 'a session gazing at the orb: it glows in the middle of a darkened screen, with dozens of embers floating around it'
    }
  ];

  var img = document.getElementById('app-screenshot');
  var prev = document.getElementById('shot-prev');
  var next = document.getElementById('shot-next');
  var caption = document.getElementById('shot-caption');
  var captionText = document.getElementById('shot-caption-text');
  var count = document.getElementById('shot-count');
  var dots = document.getElementById('shot-dots');
  if (!img || !prev || !next || !caption || !captionText || !count || !dots) return;

  var index = 0;

  function isDark() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr === 'dark';
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function render() {
    var shot = SHOTS[index];
    var src = isDark() ? shot.dark : shot.light;
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    img.setAttribute('alt', shot.alt);
    count.textContent = SHOTS.length > 1 ? (index + 1) + ' of ' + SHOTS.length + ': ' : '';
    captionText.textContent = shot.caption;
    for (var i = 0; i < dots.children.length; i++) {
      dots.children[i].classList.toggle('current', i === index);
    }
  }

  function go(step) {
    index = (index + step + SHOTS.length) % SHOTS.length;
    render();
  }

  if (SHOTS.length > 1) {
    prev.hidden = false;
    next.hidden = false;
    prev.addEventListener('click', function() { go(-1); });
    next.addEventListener('click', function() { go(1); });
    SHOTS.forEach(function(shot, i) {
      var dot = document.createElement('span');
      dot.className = 'shot-dot';
      dot.addEventListener('click', function() { go(i - index); });
      dots.appendChild(dot);
    });
    dots.hidden = false;
  }
  caption.hidden = false;

  // Preload the other shots in the current theme, so an arrow tap swaps
  // instantly instead of flashing an empty frame. Only once the carousel is
  // near the screen, like the lazy <img> itself: a visitor who never scrolls
  // this far fetches none of them.
  function preload() {
    SHOTS.forEach(function(shot, i) {
      if (i === index) return;
      var pre = new Image();
      pre.src = isDark() ? shot.dark : shot.light;
    });
  }
  if ('IntersectionObserver' in window) {
    var seen = new IntersectionObserver(function(entries) {
      if (!entries.some(function(e) { return e.isIntersecting; })) return;
      seen.disconnect();
      preload();
    }, { rootMargin: '400px' });
    seen.observe(img);
  } else {
    preload();
  }

  document.addEventListener('aloud:theme', render);
  render();
})();
