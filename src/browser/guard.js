// In-page request guard (D3, crawl-unrouted-request-block). Plain JavaScript on purpose: it is
// injected as a string (context.addInitScript), so it must not depend on any transpiler helpers.
//
// Called as `(guard)(opts)` in every frame of every page (popups and about:blank frames too),
// before any of the page's own scripts. opts: { binding, dropBeacons, beaconAllow }.
// It closes what Playwright's context.route cannot see from inside the page:
// - SharedWorker is an inert stub (an EventTarget with an unconnected port that fires 'error'), so
//   no SharedWorker ever starts: its requests would reach no route.
// - navigator.sendBeacon drops a beacon the mutating block would refuse and returns false, from
//   any frame and through any reference to it (Navigator.prototype is patched). An allowlisted
//   beacon goes to the native sendBeacon, which the route layer sees while the page is open and the
//   browser-wide Fetch session sees while it unloads.
// - Speculation rules: HTMLScriptElement.supports('speculationrules') is false, and a
//   MutationObserver retypes and removes each <script type="speculationrules"> before the browser
//   reads it. It watches the document, every shadow root a script attaches and every open shadow
//   root (declarative ones too, at any depth) inside a subtree it sees added, for inserted scripts, for a script's
//   type changing and for a script's text changing (a script inserted inert, then retyped and
//   filled, is read when its text changes). The parser runs a microtask checkpoint before it
//   prepares a script, and a script-inserted rule set is only read in a later microtask, so the
//   observer always runs first. A closed declarative shadow root is out of every script's reach.
// - fetchLater (sent after the page is gone), RTCPeerConnection and WebTransport (not HTTP) are
//   removed. Workers keep WebTransport (no init script runs there); the crawler's https tunnel is
//   what stops it everywhere (src/crawl/unrouted.ts).
// Each blocked kind is reported through window[opts.binding](kind, url): stats.blockedRequests.
// Every built-in it calls later is captured first, so a page that replaces one cannot turn a check off.
(function guard(opts) {
  var g = globalThis;
  if (Object.prototype.hasOwnProperty.call(g, '__ariadneGuard')) return;
  try {
    Object.defineProperty(g, '__ariadneGuard', { value: true });
  } catch (e) {
    return;
  }
  var own = g[opts.binding];
  function tell(kind, url) {
    try {
      var f = typeof own === 'function' ? own : g[opts.binding];
      if (typeof f === 'function') f(kind, url);
    } catch (e) {
      /* the binding is gone: nothing to count */
    }
  }
  function define(target, key, value) {
    Object.defineProperty(target, key, { value: value, writable: true, configurable: true, enumerable: false });
  }

  // ---- speculation rules ----
  var SR = 'speculationrules';
  var getAttr = Element.prototype.getAttribute;
  var setAttr = Element.prototype.setAttribute;
  var remove = Element.prototype.remove;
  var byTag = Element.prototype.getElementsByTagName;
  var fragAll = DocumentFragment.prototype.querySelectorAll;
  var toArray = Array.from;
  function isRules(el) {
    return el.localName === 'script' && String(getAttr.call(el, 'type') || '').trim().toLowerCase() === SR;
  }
  function neuter(el) {
    setAttr.call(el, 'type', 'text/x-ariadne-blocked-speculationrules');
    try {
      remove.call(el);
    } catch (e) {
      /* already detached */
    }
    tell('speculation-rules', '');
  }
  var shadowOf = Object.getOwnPropertyDescriptor(Element.prototype, 'shadowRoot').get;
  var watched = new WeakSet();
  // Every element of the added subtree, and recursively of every open shadow root inside it (a
  // declarative one has no attachShadow call; Lit SSR and nested components nest them): rules
  // scripts are neutered, and each open root found is watched from now on.
  function scan(n) {
    var list = n.nodeType === 1 ? [n].concat(toArray(byTag.call(n, '*'))) : n.nodeType === 11 ? toArray(fragAll.call(n, '*')) : [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (isRules(el)) {
        neuter(el);
        continue;
      }
      var root = shadowOf.call(el);
      if (root && !watched.has(root)) {
        observe(root);
        scan(root);
      }
    }
  }
  function check(el) {
    if (el && el.nodeType === 1 && isRules(el)) neuter(el);
  }
  // childList: inserted nodes, and a script whose children changed; characterData: a script's text
  // changed; attributes: a script's type changed.
  var watch = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['type'] };
  var observer = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.type === 'childList') {
        check(r.target);
        for (var j = 0; j < r.addedNodes.length; j++) scan(r.addedNodes[j]);
      } else if (r.type === 'characterData') {
        check(r.target.parentNode);
      } else {
        check(r.target);
      }
    }
  });
  function observe(root) {
    watched.add(root);
    observer.observe(root, watch);
  }
  observe(document);
  var attach = Element.prototype.attachShadow;
  if (typeof attach === 'function') {
    define(Element.prototype, 'attachShadow', function attachShadow(init) {
      var root = attach.call(this, init);
      observe(root);
      return root;
    });
  }
  var Script = g.HTMLScriptElement;
  if (Script && typeof Script.supports === 'function') {
    var supports = Script.supports;
    define(Script, 'supports', function (type) {
      return String(type).trim().toLowerCase() === SR ? false : supports.call(this, type);
    });
  }

  // ---- sendBeacon ----
  var nav = g.Navigator && g.Navigator.prototype;
  var beacon = nav && nav.sendBeacon;
  if (typeof beacon === 'function') {
    var allow = opts.beaconAllow.map(function (p) { return new RegExp(p, 'i'); });
    var URLCtor = URL;
    define(nav, 'sendBeacon', function sendBeacon(url) {
      if (opts.dropBeacons && arguments.length > 0) {
        var abs = null;
        try {
          abs = new URLCtor(String(url), document.baseURI).href;
        } catch (e) {
          /* not a URL: the native call throws its TypeError */
        }
        if (abs !== null && !allow.some(function (r) { return r.test(abs); })) {
          tell('beacon', abs);
          return false;
        }
      }
      return beacon.apply(this, arguments);
    });
  }

  // ---- SharedWorker ----
  if (typeof g.SharedWorker === 'function') {
    var Target = EventTarget;
    var Channel = MessageChannel;
    var Ev = Event;
    var later = setTimeout;
    var construct = Reflect.construct;
    var SharedWorker = function SharedWorker(url) {
      if (!new.target) throw new TypeError("Failed to construct 'SharedWorker': Please use the 'new' operator, this DOM object constructor cannot be called as a function.");
      tell('shared-worker', String(url));
      var w = construct(Target, [], new.target);
      Object.defineProperty(w, 'port', { value: new Channel().port1, enumerable: true });
      w.onerror = null;
      // A worker that cannot start fires 'error' at its SharedWorker object.
      later(function () {
        var e = new Ev('error');
        try {
          if (typeof w.onerror === 'function') w.onerror.call(w, e);
        } catch (err) {
          /* the page's handler threw */
        }
        w.dispatchEvent(e);
      }, 0);
      return w;
    };
    SharedWorker.prototype = Object.create(Target.prototype, { constructor: { value: SharedWorker, writable: true, configurable: true } });
    define(g, 'SharedWorker', SharedWorker);
  }

  // ---- not HTTP, or sent after the page is gone ----
  ['fetchLater', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport'].forEach(function (k) {
    try {
      delete g[k];
    } catch (e) {
      /* not configurable here */
    }
  });
})
