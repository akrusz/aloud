/* Screenshot carousel. Owns every picture's src: which slide (the arrows)
   crossed with which theme (theme.js, which fires 'aloud:theme' whenever it
   changes). Slide 1 is the phone apps, three phone shots fanned out in
   #shot-fan; the rest are desktop shots, one at a time in #app-screenshot.

   Every picture is in the site's theme, but two show a sliver of the other
   one at the bottom right (the fan's right phone, and the desktop session
   with #shot-peek over it): the .peek-over images, cut in style.css, with a
   glowing line along the cut and a sun and a moon either side, which trade
   sides with the theme (.site-dark on the stage). The note under a peeked
   slide, and a click on the theme button drawn top right in the desktop
   setup and session shots (#theme-spot), flip the site's theme through the
   page's own toggle, and the carousel follows.

   Where you are: a dot per slide under the picture, for the eye (aria-hidden,
   and a click on one jumps there, no tab stops), and "2 of 5" ahead of the
   caption for a screen reader, which reads the caption out as it changes.

   Progressive enhancement: the HTML ships the fan in the light theme with its
   dark sliver, the desktop picture and everything that needs this script
   (arrows, dots, caption, note, theme spot) hidden until it runs, so no-JS
   gets a picture rather than an empty frame. */
(function() {
  var SHOTS = [
    {
      fan: true,
      caption: 'mobile apps - ',
      link: { text: 'try now', href: 'mobile-beta/' }
    },
    {
      name: 'session',
      peek: true,
      themeSpot: true,
      caption: 'an exploration session',
      alt: "an exploration session in aloud: what the meditator said and the facilitator's short questions"
    },
    {
      name: 'easy',
      themeSpot: true,
      caption: 'easy setup: pick one and begin',
      alt: "aloud's easy setup screen: six presets to pick from, the timer and voice, and a begin button"
    },
    {
      name: 'screen',
      themeSpot: true,
      caption: 'make your own: customize your sessions',
      alt: "aloud's full setup screen: the three modes, an optional intention, and the focuses and vibes to mix and match"
    },
    {
      // Gazing turns the app dark in either theme, so one picture serves both.
      name: 'kasina',
      darkOnly: true,
      caption: 'cozy embers, if you prefer eyes open',
      alt: 'a session gazing at the orb: it glows in the middle of a darkened screen, with dozens of embers floating around it'
    }
  ];

  var stage = document.getElementById('shot-stage');
  var fan = document.getElementById('shot-fan');
  var img = document.getElementById('app-screenshot');
  var peek = document.getElementById('shot-peek');
  var peekImg = document.getElementById('shot-peek-img');
  var spot = document.getElementById('theme-spot');
  var note = document.getElementById('peek-note');
  var prev = document.getElementById('shot-prev');
  var next = document.getElementById('shot-next');
  var caption = document.getElementById('shot-caption');
  var captionText = document.getElementById('shot-caption-text');
  var count = document.getElementById('shot-count');
  var dots = document.getElementById('shot-dots');
  if (!stage || !fan || !img || !peek || !peekImg || !spot || !note || !prev || !next ||
      !caption || !captionText || !count || !dots) return;
  var phones = fan.querySelectorAll('img[data-shot]');

  var index = 0;

  function isDark() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr === 'dark';
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function file(name, dark) {
    return 'assets/aloud-' + name + '-' + (dark ? 'dark' : 'light') + '.webp';
  }

  function slideSrc(shot, dark) {
    return file(shot.name, dark || !!shot.darkOnly);
  }

  function setSrc(el, src) {
    if (el.getAttribute('src') !== src) el.setAttribute('src', src);
  }

  function render() {
    var shot = SHOTS[index];
    var dark = isDark();
    fan.hidden = !shot.fan;
    img.hidden = !!shot.fan;
    peek.hidden = !shot.peek;
    spot.hidden = !shot.themeSpot;
    stage.classList.toggle('desk-peek', !!shot.peek);
    stage.classList.toggle('site-dark', dark);
    note.classList.toggle('off', !(shot.fan || shot.peek));
    for (var i = 0; i < phones.length; i++) {
      var over = phones[i].classList.contains('peek-over');
      setSrc(phones[i], file(phones[i].getAttribute('data-shot'), over ? !dark : dark));
    }
    if (!shot.fan) {
      setSrc(img, slideSrc(shot, dark));
      img.setAttribute('alt', shot.alt);
      if (shot.peek) setSrc(peekImg, slideSrc(shot, !dark));
    }
    count.textContent = SHOTS.length > 1 ? (index + 1) + ' of ' + SHOTS.length + ': ' : '';
    captionText.textContent = shot.caption;
    if (shot.link) {
      var a = document.createElement('a');
      a.href = shot.link.href;
      a.textContent = shot.link.text;
      captionText.appendChild(a);
    }
    for (var j = 0; j < dots.children.length; j++) {
      dots.children[j].classList.toggle('current', j === index);
    }
  }

  function go(step) {
    index = (index + step + SHOTS.length) % SHOTS.length;
    render();
  }

  // The page's own toggle, so a flip from here is the same as one from there:
  // remembered for its 4 hours, and announced with 'aloud:theme'.
  function flipTheme() {
    var toggle = document.getElementById('theme-toggle');
    if (toggle) toggle.click();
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
  note.hidden = false;
  note.addEventListener('click', flipTheme);
  spot.addEventListener('click', flipTheme);
  caption.hidden = false;

  // Preload the other slides in the current theme, peeks included, so an
  // arrow tap swaps instantly instead of flashing an empty frame. Only once
  // the carousel is near the screen, like the lazy <img>s themselves: a
  // visitor who never scrolls this far fetches none of them. A theme flip
  // after that preloads the new theme's.
  var preloaded = false;
  function preload() {
    preloaded = true;
    var dark = isDark();
    SHOTS.forEach(function(shot, i) {
      if (shot.fan || i === index) return;
      new Image().src = slideSrc(shot, dark);
      if (shot.peek) new Image().src = slideSrc(shot, !dark);
    });
  }
  if ('IntersectionObserver' in window) {
    var seen = new IntersectionObserver(function(entries) {
      if (!entries.some(function(e) { return e.isIntersecting; })) return;
      seen.disconnect();
      preload();
    }, { rootMargin: '400px' });
    seen.observe(stage);
  } else {
    preload();
  }

  document.addEventListener('aloud:theme', function() {
    render();
    if (preloaded) preload();
  });
  render();
})();
