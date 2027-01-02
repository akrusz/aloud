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
  // docs/zh/index.html has the same carousel: its words in Chinese, its
  // pictures and links one folder up (root, below).
  var zh = /^zh\b/.test(document.documentElement.lang);
  var SHOTS = [
    {
      fan: true,
      caption: zh ? '手机应用 - ' : 'Mobile apps - ',
      link: { text: zh ? '去试试（英文）' : 'Try now', href: 'mobile-beta/' }
    },
    {
      name: 'session',
      peek: true,
      themeSpot: true,
      caption: zh ? '一次探索冥想' : 'An exploration session',
      alt: zh ? 'aloud 里的一次探索冥想：冥想者说的话，和引导者简短的提问'
        : "an exploration session in aloud: what the meditator said and the facilitator's short questions"
    },
    {
      name: 'easy',
      themeSpot: true,
      caption: zh ? '选个预设马上开始，或者定制自己的冥想' : 'Start right away with a preset, or customize your own session',
      alt: zh ? 'aloud 的第一个页面，三座小山可选：预设、自定义和其他方式。发光的光球在山后升起'
        : "aloud's first screen, three hills to choose from: Presets, Custom and Other Types. The glowing orb rising behind them"
    },
    {
      name: 'screen',
      themeSpot: true,
      caption: zh ? '自定义：先选注意力放在哪里，再选你喜欢的氛围'
        : "Custom: pick something to put your attention on, then select the vibe you'd like",
      alt: zh ? '自定义的第二步“选一种氛围”：六种氛围，选中了“轻松有玩心”和“感觉不错”'
        : "Custom's second step, Choose a vibe: six vibes, with Playful & light and Feeling good picked"
    },
    {
      // Gazing turns the app dark in either theme, so one picture serves both.
      name: 'kasina',
      darkOnly: true,
      // No-break spaces after the comma, so that is where a phone wraps it.
      caption: zh ? '想睁着眼睛？还有随季节变换的温馨画面' : 'Cozy seasonal visuals, if\u00a0you\u00a0prefer\u00a0eyes\u00a0open',
      alt: zh ? '凝视光球的冥想：光球浮在变暗的屏幕中间，周围是当季的画面'
        : 'a session gazing at the orb: it floats in the middle of a darkened screen, with the season\'s visuals around it'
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
  // The site's root, relative to this page: whatever leads up to assets/ in
  // the page's own picture ('' on the home page, '../' on docs/zh/).
  var root = (img.getAttribute('src') || '').replace(/assets\/[^\/]*$/, '');

  var index = 0;

  function isDark() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr === 'dark';
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function file(name, dark) {
    return root + 'assets/aloud-' + name + '-' + (dark ? 'dark' : 'light') + '.webp';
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
    count.textContent = SHOTS.length < 2 ? ''
      : zh ? '第 ' + (index + 1) + ' 张，共 ' + SHOTS.length + ' 张：'
      : (index + 1) + ' of ' + SHOTS.length + ': ';
    captionText.textContent = shot.caption;
    if (shot.link) {
      var a = document.createElement('a');
      a.href = root + shot.link.href;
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
