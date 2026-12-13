// Theme toggle
(function() {
  const toggle = document.getElementById("themeToggle");
  if (!toggle) return;
  function getSaved() { try { return localStorage.getItem("album-theme"); } catch (e) { return null; } }
  function setSaved(v) { try { localStorage.setItem("album-theme", v); } catch (e) {} }
  const saved = getSaved();
  if (saved) {
    document.documentElement.dataset.scheme = saved;
  } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
    document.documentElement.dataset.scheme = "dark";
  }
  toggle.addEventListener("click", function() {
    const current = document.documentElement.dataset.scheme;
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.dataset.scheme = next;
    setSaved(next);
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function(e) {
    if (!getSaved()) {
      document.documentElement.dataset.scheme = e.matches ? "dark" : "light";
    }
  });
})();

// Image load shimmer fade-in (decode + double-rAF guarantees smooth transition)
document.querySelectorAll('.img-wrap img').forEach(function(img) {
  var wrap = img.parentElement;
  var done = false;
  function reveal() {
    if (done) return;
    done = true;
    requestAnimationFrame(function() {
      requestAnimationFrame(function() {
        img.classList.add('is-loaded');
        wrap.classList.add('is-loaded');
      });
    });
  }
  function onLoad() {
    if (typeof img.decode === 'function') {
      img.decode().then(reveal, reveal);
    } else {
      reveal();
    }
  }
  if (img.complete && img.naturalWidth > 0) {
    onLoad();
  } else {
    img.addEventListener('load', onLoad, { once: true });
    img.addEventListener('error', reveal, { once: true });
  }
});

// Pinterest-style masonry layout & Lightbox
(function() {
  var grids = document.querySelectorAll(".photo-grid");
  if (!grids.length) return;

  // Tag items in chronological order before masonry redistributes them across columns
  var allItems = [];
  document.querySelectorAll(".photo-item").forEach(function(fig, i) {
    var img = fig.querySelector("img");
    var cap = fig.querySelector("figcaption");
    if (img) {
      fig.dataset.lbIndex = String(allItems.length);
      allItems.push({ thumb: img.src, src: fig.dataset.full || img.src, alt: img.alt, caption: cap ? cap.textContent : "" });
    }
  });

  function getNumCols() {
    var w = window.innerWidth;
    if (w <= 768) return 1;
    if (w <= 1024) return 3;
    return 4;
  }

  function layoutMasonry(grid) {
    var items = Array.from(grid.querySelectorAll(".photo-item"));
    if (!items.length) return;
    // Restore original chronological order before re-distributing on resize
    items.sort(function(a, b) {
      return Number(a.dataset.lbIndex || 0) - Number(b.dataset.lbIndex || 0);
    });
    grid.querySelectorAll(".photo-col").forEach(function(c) { c.remove(); });
    var numCols = getNumCols();
    var gapSize = 12;
    var colW = (grid.clientWidth - gapSize * (numCols - 1)) / numCols;

    // Batch-append into an off-flow fixed-width measurer (1 write), then read all
    // offsetHeights in a single pass (1 reflow instead of N). Items stay connected
    // to the DOM and outside the pre-ready flex container so heights are exact.
    var measurer = document.createElement("div");
    measurer.style.cssText = "position:absolute;visibility:hidden;top:0;left:0;width:" + colW + "px;";
    var measureFrag = document.createDocumentFragment();
    items.forEach(function(item) { measureFrag.appendChild(item); });
    measurer.appendChild(measureFrag);
    grid.appendChild(measurer);
    var heights = items.map(function(item) { return item.offsetHeight; });
    measurer.remove();

    var cols = [];
    var colHeights = [];
    var colFrag = document.createDocumentFragment();
    for (var c = 0; c < numCols; c++) {
      var col = document.createElement("div");
      col.className = "photo-col";
      cols.push(col);
      colHeights.push(0);
      colFrag.appendChild(col);
    }
    items.forEach(function(item, i) {
      var shortest = 0;
      var minH = colHeights[0];
      for (var c = 1; c < numCols; c++) {
        if (colHeights[c] < minH) { minH = colHeights[c]; shortest = c; }
      }
      cols[shortest].appendChild(item);
      colHeights[shortest] += heights[i] + (colHeights[shortest] > 0 ? gapSize : 0);
    });
    grid.appendChild(colFrag);
  }

  // Lightbox (event delegation — works immediately on desktop & mobile)
  var lb = document.createElement("div");
  lb.className = "lightbox";
  lb.innerHTML = '<button class="lightbox-close">\u00d7</button>' +
    '<button class="lightbox-nav lightbox-prev"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>' +
    '<button class="lightbox-nav lightbox-next"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg></button>' +
    '<img src="" alt="" />' +
    '<div class="lightbox-caption"></div>';
  document.body.appendChild(lb);

  var lbImg = lb.querySelector("img");
  var lbCaption = lb.querySelector(".lightbox-caption");
  var lbClose = lb.querySelector(".lightbox-close");
  var lbPrev = lb.querySelector(".lightbox-prev");
  var lbNext = lb.querySelector(".lightbox-next");
  var currentIndex = 0;

  function open(index) {
    currentIndex = index;
    show(currentIndex);
    lb.classList.add("is-open");
    document.body.style.overflow = "hidden";
  }
  var preloaded = new Set();
  var loadedFull = new Set();
  var showToken = 0;

  function preloadFull(index) {
    var item = allItems[index];
    if (!item || !item.src || preloaded.has(item.src)) return;
    preloaded.add(item.src);
    var im = new Image();
    im.onload = function() { loadedFull.add(item.src); };
    im.src = item.src;
  }
  function show(index) {
    var item = allItems[index];
    if (!item) return;
    var token = ++showToken;
    lbImg.alt = item.alt;
    lbCaption.textContent = item.caption;
    lbPrev.style.display = allItems.length > 1 ? "" : "none";
    lbNext.style.display = allItems.length > 1 ? "" : "none";

    if (item.src === item.thumb || loadedFull.has(item.src)) {
      lbImg.src = item.src;
    } else {
      // Show cached thumbnail immediately (zero black screen), then swap to full-res
      lbImg.src = item.thumb;
      preloaded.add(item.src);
      var hi = new Image();
      hi.onload = function() {
        loadedFull.add(item.src);
        if (showToken === token && lb.classList.contains("is-open")) {
          lbImg.src = item.src;
        }
      };
      hi.src = item.src;
    }

    if (allItems.length > 1) {
      preloadFull((index + 1) % allItems.length);
      preloadFull((index - 1 + allItems.length) % allItems.length);
    }
  }
  function close() {
    showToken++;
    lb.classList.remove("is-open");
    lbImg.src = "";
    document.body.style.overflow = "";
  }
  function prev() {
    currentIndex = (currentIndex - 1 + allItems.length) % allItems.length;
    show(currentIndex);
  }
  function next() {
    currentIndex = (currentIndex + 1) % allItems.length;
    show(currentIndex);
  }

  grids.forEach(function(grid) {
    grid.addEventListener("pointerover", function(e) {
      if (e.pointerType === "touch") return;
      var fig = e.target.closest(".photo-item");
      if (!fig || fig.dataset.lbIndex === undefined) return;
      preloadFull(Number(fig.dataset.lbIndex));
    });
    grid.addEventListener("click", function(e) {
      var fig = e.target.closest(".photo-item");
      if (!fig || fig.dataset.lbIndex === undefined) return;
      open(Number(fig.dataset.lbIndex));
    });
  });

  lbClose.addEventListener("click", function(e) { e.stopPropagation(); close(); });
  lbPrev.addEventListener("click", function(e) { e.stopPropagation(); prev(); });
  lbNext.addEventListener("click", function(e) { e.stopPropagation(); next(); });
  lb.addEventListener("click", function(e) { if (e.target === lb || e.target === lbImg) close(); });
  document.addEventListener("keydown", function(e) {
    if (!lb.classList.contains("is-open")) return;
    if (e.key === "Escape") close();
    if (e.key === "ArrowLeft") prev();
    if (e.key === "ArrowRight") next();
  });

  var touchStartX = 0;
  lb.addEventListener("touchstart", function(e) { touchStartX = e.changedTouches[0].screenX; }, { passive: true });
  lb.addEventListener("touchend", function(e) {
    var dx = e.changedTouches[0].screenX - touchStartX;
    if (dx > 50) prev();
    else if (dx < -50) next();
  }, { passive: true });

  // Masonry bootstrap
  var isMobile = window.innerWidth <= 768;
  if (isMobile) {
    grids.forEach(function(g) { g.classList.add("is-ready"); });
    return;
  }

  var onReadyCalled = false;
  function onReady() {
    if (onReadyCalled) return;
    onReadyCalled = true;
    grids.forEach(layoutMasonry);
    grids.forEach(function(g) { g.classList.add("is-ready"); });
    document.querySelectorAll(".photo-grid-loader").forEach(function(s) { s.remove(); });
  }

  // Only wait for images lacking explicit width/height attributes; when all images
  // carry intrinsic dimensions, masonry computes exact heights immediately.
  var unsized = Array.from(document.querySelectorAll(".photo-item img")).filter(function(img) {
    return !(img.hasAttribute("width") && img.hasAttribute("height"));
  });

  if (unsized.length === 0) {
    onReady();
  } else {
    grids.forEach(function(grid) {
      var spinner = document.createElement("div");
      spinner.className = "photo-grid-loader";
      spinner.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2" fill="none" stroke-dasharray="31.4 31.4" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite"/></circle></svg>';
      grid.parentNode.insertBefore(spinner, grid);
    });
    var loaded = 0;
    var total = unsized.length;
    unsized.forEach(function(img) {
      if (img.complete) { loaded++; if (loaded === total) onReady(); }
      else {
        img.addEventListener("load", function() { loaded++; if (loaded === total) onReady(); });
        img.addEventListener("error", function() { loaded++; if (loaded === total) onReady(); });
      }
    });
    setTimeout(onReady, 3000);
  }

  var lastCols = getNumCols();
  var resizeTimer;
  window.addEventListener("resize", function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      if (window.innerWidth <= 768) return;
      var nextCols = getNumCols();
      if (nextCols === lastCols) return;
      lastCols = nextCols;
      grids.forEach(function(g) {
        if (g.classList.contains("is-ready")) layoutMasonry(g);
      });
    }, 200);
  });
})();
