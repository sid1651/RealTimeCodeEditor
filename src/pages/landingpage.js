// src/pages/landingpage.js — Kódikos landing
import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  motion,
  useScroll,
  useTransform,
  useSpring,
  useInView,
  useReducedMotion,
  AnimatePresence,
  animate,
} from "framer-motion";
import {
  Users,
  Terminal,
  Shield,
  Sparkles,
  Zap,
  Globe,
  ArrowRight,
  Menu,
  X,
  Star,
  Code2,
  MessageSquare,
  Play,
  Braces,
  FileCode2,
  Cpu,
} from "lucide-react";
import "./landing.css";

const GithubIcon = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
);

const LinkedinIcon = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.225 0z" />
  </svg>
);

/* ---------------- animation presets ---------------- */
const fadeUp = {
  hidden: { opacity: 0, y: 32 },
  show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: [0.21, 0.47, 0.32, 0.98] } },
};

const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12 } },
};

/* ---------------- helpers ---------------- */
function Reveal({ children, className, delay = 0, ...rest }) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, margin: "-80px" }}
      variants={{
        hidden: { opacity: 0, y: 36 },
        show: {
          opacity: 1,
          y: 0,
          transition: { duration: 0.7, delay, ease: [0.21, 0.47, 0.32, 0.98] },
        },
      }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

function CountUp({ to, suffix = "", decimals = 0 }) {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, margin: "-60px" });
  const reduce = useReducedMotion();

  useEffect(() => {
    if (!inView || !ref.current) return;
    if (reduce) {
      ref.current.textContent = to.toFixed(decimals) + suffix;
      return;
    }
    const controls = animate(0, to, {
      duration: 1.8,
      ease: [0.16, 1, 0.3, 1],
      onUpdate(value) {
        if (ref.current) {
          ref.current.textContent = value.toFixed(decimals) + suffix;
        }
      },
    });
    return () => controls.stop();
  }, [inView, to, suffix, decimals, reduce]);

  return <span ref={ref}>0{suffix}</span>;
}

/* ---------------- typed code demo ---------------- */
const CODE_LINES = [
  [
    { t: "cm", v: "// room: kodikos/live-demo — 3 editors online" },
  ],
  [
    { t: "kw", v: "import" },
    { t: "var", v: " { createRoom } " },
    { t: "kw", v: "from" },
    { t: "str", v: " 'kodikos'" },
    { t: "punc", v: ";" },
  ],
  [],
  [
    { t: "kw", v: "const" },
    { t: "var", v: " room " },
    { t: "punc", v: "= " },
    { t: "kw", v: "await" },
    { t: "fn", v: " createRoom" },
    { t: "punc", v: "({" },
  ],
  [
    { t: "var", v: "  language" },
    { t: "punc", v: ": " },
    { t: "str", v: "'react'" },
    { t: "punc", v: "," },
  ],
  [
    { t: "var", v: "  invite" },
    { t: "punc", v: ": " },
    { t: "punc", v: "[" },
    { t: "str", v: "'maya'" },
    { t: "punc", v: ", " },
    { t: "str", v: "'arjun'" },
    { t: "punc", v: "]," },
  ],
  [
    { t: "punc", v: "});" },
  ],
  [],
  [
    { t: "var", v: "room" },
    { t: "punc", v: "." },
    { t: "fn", v: "onKeystroke" },
    { t: "punc", v: "((" },
    { t: "var", v: "change" },
    { t: "punc", v: ") => " },
    { t: "fn", v: "sync" },
    { t: "punc", v: "(" },
    { t: "var", v: "change" },
    { t: "punc", v: "));" },
  ],
  [
    { t: "cm", v: "// every keystroke, everywhere, instantly ⚡" },
  ],
];

function TypedCode() {
  const reduce = useReducedMotion();
  const ref = useRef(null);
  const inView = useInView(ref, { once: true, margin: "-60px" });
  // progress = number of characters revealed across the whole snippet
  const [progress, setProgress] = useState(0);

  const lineLengths = CODE_LINES.map((line) =>
    line.reduce((n, tok) => n + tok.v.length, 0)
  );
  const total = lineLengths.reduce((a, b) => a + b, 0);

  useEffect(() => {
    if (!inView || reduce) return;
    let i = 0;
    const id = setInterval(() => {
      i += 2;
      setProgress(i);
      if (i >= total) clearInterval(id);
    }, 24);
    return () => clearInterval(id);
  }, [inView, reduce, total]);

  const shown = reduce ? total : progress;

  let consumed = 0;
  return (
    <div className="lp-code" ref={ref} aria-label="Animated collaborative code example">
      {CODE_LINES.map((line, li) => {
        const lineStart = consumed;
        consumed += lineLengths[li];
        const visibleInLine = Math.max(0, Math.min(lineLengths[li], shown - lineStart));
        if (visibleInLine <= 0 && shown < total && lineStart > shown) {
          return <div key={li}>{" "}</div>;
        }
        let used = 0;
        const isTypingHere = shown < total && shown >= lineStart && shown <= lineStart + lineLengths[li];
        return (
          <div key={li}>
            <span className="ln">{li + 1}</span>
            {line.map((tok, ti) => {
              const remain = visibleInLine - used;
              used += tok.v.length;
              if (remain <= 0) return null;
              return (
                <span key={ti} className={`lp-tok-${tok.t}`}>
                  {tok.v.slice(0, remain)}
                </span>
              );
            })}
            {isTypingHere && <span className="lp-caret" />}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- remote cursors ---------------- */
function RemoteCursor({ name, color, path, duration }) {
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <motion.div
      className="lp-remote-cursor"
      animate={{ left: path.map((p) => p[0]), top: path.map((p) => p[1]) }}
      transition={{ duration, repeat: Infinity, repeatType: "mirror", ease: "easeInOut" }}
    >
      <svg width="16" height="20" viewBox="0 0 16 20" fill="none" aria-hidden="true">
        <path d="M1 1L15 8.5L8.5 10.5L6 19L1 1Z" fill={color} stroke="#08080c" strokeWidth="1" />
      </svg>
      <span className="lp-remote-flag" style={{ background: color }}>{name}</span>
    </motion.div>
  );
}

/* ---------------- page ---------------- */
const LANGS = [
  { icon: <Braces size={16} />, label: "JavaScript" },
  { icon: <FileCode2 size={16} />, label: "HTML + CSS" },
  { icon: <Code2 size={16} />, label: "React Studio" },
  { icon: <Terminal size={16} />, label: "Python" },
  { icon: <Cpu size={16} />, label: "C" },
  { icon: <Cpu size={16} />, label: "C++" },
  { icon: <Zap size={16} />, label: "Live Preview" },
  { icon: <Users size={16} />, label: "Multiplayer" },
  { icon: <Sparkles size={16} />, label: "AI Assistant" },
];

const FEATURES = [
  {
    icon: <Users size={22} />,
    title: "Real-time multiplayer editing",
    text: "Every keystroke streams to everyone in the room instantly. See live cursors, presence, and who is typing — like Google Docs, but for code.",
    wide: true,
    demo: (
      <div className="lp-card-demo" aria-hidden="true">
        <div className="lp-typing-row">
          <span className="lp-typing-dot" style={{ background: "#22d3ee" }} />
          <span><b style={{ color: "#67e8f9" }}>maya</b> is typing in App.js…</span>
        </div>
        <div className="lp-typing-row">
          <span className="lp-typing-dot" style={{ background: "#e879f9" }} />
          <span><b style={{ color: "#f0abfc" }}>arjun</b> joined the room</span>
        </div>
        <div className="lp-typing-row">
          <span className="lp-typing-dot" style={{ background: "#4ade80" }} />
          <span><b style={{ color: "#86efac" }}>you</b> ran the project — 0 errors</span>
        </div>
      </div>
    ),
  },
  {
    icon: <Terminal size={22} />,
    title: "Five languages, one room",
    text: "HTML/CSS/JS, React Studio, Python, C, and C++ rooms — each with the right tooling, terminal, and live output built in.",
  },
  {
    icon: <Sparkles size={22} />,
    title: "AI pair programmer",
    text: "Ask the built-in AI assistant to explain, refactor, or generate code. Review its proposal as a diff before it touches your files.",
  },
  {
    icon: <Zap size={22} />,
    title: "Instant live preview",
    text: "Watch HTML, CSS, and React render as you type. No save button, no refresh — the preview is always in sync with the room.",
  },
  {
    icon: <Shield size={22} />,
    title: "Private & secure rooms",
    text: "Role-based invites with editor and spectator links. Perfect for interviews, teaching, and pairing without giving up control.",
  },
  {
    icon: <Globe size={22} />,
    title: "Community showcase",
    text: "Publish finished projects to the community gallery, embed them anywhere, and remix what others have built.",
    wide: true,
  },
];

const QUOTES = [
  {
    name: "Maya Krishnan",
    role: "Frontend Engineer",
    color: "#8b5cf6",
    text: "We run all our pairing interviews on Kódikos now. Candidates join with one link, we watch them think in real time, and the spectator mode is perfect for panel rounds.",
  },
  {
    name: "Arjun Patel",
    role: "CS Instructor",
    color: "#22d3ee",
    text: "I teach Python to 40 students at once. Everyone codes in their own room while I hop between them live. It replaced three separate tools for me.",
  },
  {
    name: "Sara Alvarez",
    role: "Indie Hacker",
    color: "#e879f9",
    text: "The React studio with live preview plus the AI assistant is stupidly fast for prototyping. I sketch an idea with a friend and we ship the same night.",
  },
];

const LandingPage = () => {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const { scrollYProgress } = useScroll();
  const progressX = useSpring(scrollYProgress, { stiffness: 120, damping: 24, mass: 0.3 });

  const heroRef = useRef(null);
  const { scrollYProgress: heroProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });
  const windowY = useTransform(heroProgress, [0, 1], [0, reduce ? 0 : 120]);
  const windowScale = useTransform(heroProgress, [0, 1], [1, reduce ? 1 : 0.95]);
  const heroFade = useTransform(heroProgress, [0, 0.7], [1, reduce ? 1 : 0]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const headline = ["Code", "together.", "Ship"];

  const handleCardMouse = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
  };

  return (
    <div className="lp">
      <motion.div className="lp-progress" style={{ scaleX: progressX }} aria-hidden="true" />

      {/* ambient background */}
      <div className="lp-bg" aria-hidden="true">
        <div className="lp-grid" />
        <div className="lp-orb lp-orb-a" />
        <div className="lp-orb lp-orb-b" />
        <div className="lp-orb lp-orb-c" />
      </div>

      {/* navbar */}
      <nav className={`lp-nav ${scrolled ? "scrolled" : ""}`} aria-label="Main navigation">
        <Link to="/" className="lp-nav-logo">
          <img src="/logo-dark.png" alt="Kódikos logo" />
          <span>Kódikos</span>
        </Link>

        <ul className="lp-nav-links">
          <li><a href="#features">Features</a></li>
          <li><a href="#how">How it works</a></li>
          <li><a href="#testimonials">Loved by devs</a></li>
        </ul>

        <div className="lp-nav-actions">
          <Link to="/signin" className="lp-btn-ghost">Log in</Link>
          <Link to="/signup" className="lp-btn-primary">
            Get started <ArrowRight size={16} />
          </Link>
          <button
            type="button"
            className="lp-burger"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </nav>

      <AnimatePresence>
        {menuOpen && (
          <motion.div
            className="lp-mobile-menu"
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.98 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
          >
            <a href="#features" onClick={() => setMenuOpen(false)}>Features</a>
            <a href="#how" onClick={() => setMenuOpen(false)}>How it works</a>
            <a href="#testimonials" onClick={() => setMenuOpen(false)}>Loved by devs</a>
            <Link to="/signin" onClick={() => setMenuOpen(false)}>Log in</Link>
            <Link to="/signup" className="lp-btn-primary" onClick={() => setMenuOpen(false)}>
              Get started <ArrowRight size={16} />
            </Link>
          </motion.div>
        )}
      </AnimatePresence>

      <main className="lp-main">
        {/* ---------- hero ---------- */}
        <header className="lp-hero" ref={heroRef}>
          <motion.div style={{ opacity: heroFade }}>
            <motion.div variants={stagger} initial="hidden" animate="show">
              <motion.span className="lp-badge" variants={fadeUp}>
                <span className="lp-badge-dot" />
                Now with an AI pair programmer in every room
              </motion.span>

              <h1>
                {headline.map((word, i) => (
                  <motion.span
                    key={word}
                    className="lp-word"
                    initial={{ opacity: 0, y: 40, rotateX: 40 }}
                    animate={{ opacity: 1, y: 0, rotateX: 0 }}
                    transition={{ duration: 0.7, delay: 0.15 + i * 0.12, ease: [0.21, 0.47, 0.32, 0.98] }}
                  >
                    {word}&nbsp;
                  </motion.span>
                ))}
                <motion.span
                  className="lp-word lp-grad-text"
                  initial={{ opacity: 0, y: 40, rotateX: 40 }}
                  animate={{ opacity: 1, y: 0, rotateX: 0 }}
                  transition={{ duration: 0.7, delay: 0.15 + 3 * 0.12, ease: [0.21, 0.47, 0.32, 0.98] }}
                >
                  faster.
                </motion.span>
              </h1>

              <motion.p className="lp-hero-sub" variants={fadeUp}>
                Kódikos is a real-time collaborative code editor. Spin up a room,
                share one link, and build in HTML, React, Python, C, or C++ with
                live preview, a shared terminal, and AI assistance.
              </motion.p>

              <motion.div className="lp-hero-ctas" variants={fadeUp}>
                <button className="lp-btn-primary lp-btn-lg" onClick={() => navigate("/home")}>
                  Start coding — it's free <ArrowRight size={18} />
                </button>
                <a className="lp-btn-ghost lp-btn-lg" href="#features">
                  <Play size={16} /> See it in action
                </a>
              </motion.div>

              <motion.div className="lp-hero-proof" variants={fadeUp}>
                <span className="lp-avatars" aria-hidden="true">
                  {[
                    ["MK", "#8b5cf6"],
                    ["AP", "#0ea5e9"],
                    ["SA", "#e879f9"],
                    ["RD", "#22c55e"],
                    ["+", "#334155"],
                  ].map(([txt, bg]) => (
                    <span key={txt} className="lp-avatar" style={{ background: bg }}>{txt}</span>
                  ))}
                </span>
                <span>Trusted by developers, teachers & interviewers worldwide</span>
              </motion.div>
            </motion.div>
          </motion.div>

          {/* code window */}
          <motion.div
            className="lp-hero-visual"
            style={{ y: windowY, scale: windowScale }}
            initial={{ opacity: 0, y: 80 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, delay: 0.5, ease: [0.21, 0.47, 0.32, 0.98] }}
          >
            <div className="lp-window">
              <div className="lp-window-glow" aria-hidden="true" />
              <div className="lp-window-bar">
                <div className="lp-dots" aria-hidden="true"><span /><span /><span /></div>
                <div className="lp-tabs">
                  <span className="lp-tab active">room.js</span>
                  <span className="lp-tab">App.jsx</span>
                  <span className="lp-tab">styles.css</span>
                </div>
                <span className="lp-live-pill"><span className="lp-badge-dot" />LIVE · 3</span>
              </div>

              <div style={{ position: "relative" }}>
                <TypedCode />
                <RemoteCursor
                  name="maya"
                  color="#22d3ee"
                  duration={7}
                  path={[["18%", "22%"], ["55%", "38%"], ["30%", "62%"], ["70%", "30%"]]}
                />
                <RemoteCursor
                  name="arjun"
                  color="#e879f9"
                  duration={9}
                  path={[["70%", "70%"], ["35%", "45%"], ["60%", "20%"], ["25%", "75%"]]}
                />
              </div>
            </div>

            {/* floating panels */}
            <motion.div
              className="lp-float-card lp-float-chat"
              animate={reduce ? {} : { y: [0, -12, 0] }}
              transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
            >
              <div className="lp-float-head">
                <MessageSquare size={15} color="#22d3ee" /> maya
              </div>
              <p>pushed the fix — check the preview, it's live for everyone 🎉</p>
            </motion.div>

            <motion.div
              className="lp-float-card lp-float-run"
              animate={reduce ? {} : { y: [0, 10, 0] }}
              transition={{ duration: 6, repeat: Infinity, ease: "easeInOut", delay: 1 }}
            >
              <div className="lp-float-head">
                <Terminal size={15} color="#4ade80" /> output
              </div>
              <div className="lp-run-line">$ run project</div>
              <div className="lp-run-ok">✓ compiled in 0.4s — 0 errors</div>
            </motion.div>
          </motion.div>
        </header>

        {/* ---------- marquee ---------- */}
        <section className="lp-marquee-section" aria-label="Supported technologies">
          <p className="lp-marquee-label">Everything you need in the browser</p>
          <div className="lp-marquee">
            <div className="lp-marquee-track">
              {[...LANGS, ...LANGS].map((item, i) => (
                <span className="lp-chip" key={i}>
                  {item.icon}
                  {item.label}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- features bento ---------- */}
        <section className="lp-section" id="features">
          <Reveal>
            <span className="lp-eyebrow">Features</span>
            <h2 className="lp-h2">
              Everything a <span className="lp-grad-text">shared codebase</span> needs
            </h2>
            <p className="lp-section-sub">
              From the first keystroke to the final deploy — Kódikos keeps the whole
              room in perfect sync.
            </p>
          </Reveal>

          <motion.div
            className="lp-bento"
            variants={stagger}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: "-60px" }}
          >
            {FEATURES.map((f) => (
              <motion.article
                key={f.title}
                className={`lp-card ${f.wide ? "lp-card-tall" : ""}`}
                variants={fadeUp}
                onMouseMove={handleCardMouse}
              >
                <div className="lp-card-icon">{f.icon}</div>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
                {f.demo}
              </motion.article>
            ))}
          </motion.div>
        </section>

        {/* ---------- how it works ---------- */}
        <section className="lp-section" id="how">
          <Reveal>
            <span className="lp-eyebrow">How it works</span>
            <h2 className="lp-h2">From zero to pairing in <span className="lp-grad-text">30 seconds</span></h2>
          </Reveal>

          <motion.div
            className="lp-steps"
            variants={stagger}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: "-60px" }}
          >
            <motion.div
              className="lp-step-line"
              initial={{ scaleX: 0 }}
              whileInView={{ scaleX: 1 }}
              viewport={{ once: true }}
              transition={{ duration: 1.2, ease: "easeOut", delay: 0.3 }}
              aria-hidden="true"
            />
            {[
              {
                num: "01",
                title: "Create a room",
                text: "Pick your stack — vanilla web, React, Python, C, or C++ — and Kódikos scaffolds the workspace instantly.",
              },
              {
                num: "02",
                title: "Share one link",
                text: "Send editor invites to collaborators and spectator links to reviewers. No installs, no sign-up friction for guests.",
              },
              {
                num: "03",
                title: "Build together, live",
                text: "Type, run, preview, and chat in the same window. The AI assistant reviews and proposes diffs when you're stuck.",
              },
            ].map((s) => (
              <motion.article className="lp-step" key={s.num} variants={fadeUp}>
                <span className="lp-step-num">{s.num}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </motion.article>
            ))}
          </motion.div>
        </section>

        {/* ---------- stats ---------- */}
        <section className="lp-stats-band" aria-label="Kódikos in numbers">
          <div className="lp-stats">
            {[
              { to: 5, suffix: "", label: "languages & studios", decimals: 0 },
              { to: 40, suffix: "ms", label: "median sync latency", decimals: 0 },
              { to: 99.9, suffix: "%", label: "room uptime", decimals: 1 },
              { to: 1, suffix: " link", label: "to invite your whole team", decimals: 0 },
            ].map((s) => (
              <Reveal className="lp-stat" key={s.label}>
                <div className="lp-stat-value">
                  <CountUp to={s.to} suffix={s.suffix} decimals={s.decimals} />
                </div>
                <div className="lp-stat-label">{s.label}</div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ---------- testimonials ---------- */}
        <section className="lp-section" id="testimonials">
          <Reveal>
            <span className="lp-eyebrow">Testimonials</span>
            <h2 className="lp-h2">Loved by people who <span className="lp-grad-text">ship together</span></h2>
          </Reveal>

          <motion.div
            className="lp-quotes"
            variants={stagger}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: "-60px" }}
          >
            {QUOTES.map((q) => (
              <motion.figure className="lp-quote" key={q.name} variants={fadeUp} style={{ margin: 0 }}>
                <div className="lp-stars" aria-label="5 out of 5 stars">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} size={15} fill="currentColor" />
                  ))}
                </div>
                <p>“{q.text}”</p>
                <figcaption className="lp-quote-author">
                  <span className="lp-avatar" style={{ background: q.color }}>
                    {q.name.split(" ").map((w) => w[0]).join("")}
                  </span>
                  <span>
                    <div className="lp-quote-name">{q.name}</div>
                    <div className="lp-quote-role">{q.role}</div>
                  </span>
                </figcaption>
              </motion.figure>
            ))}
          </motion.div>
        </section>

        {/* ---------- CTA ---------- */}
        <section className="lp-cta">
          <div className="lp-cta-glow" aria-hidden="true" />
          {[420, 620, 820].map((size, i) => (
            <motion.div
              key={size}
              className="lp-cta-ring"
              style={{ width: size, height: size }}
              animate={reduce ? {} : { scale: [1, 1.06, 1], opacity: [0.5, 0.9, 0.5] }}
              transition={{ duration: 6, repeat: Infinity, ease: "easeInOut", delay: i * 0.8 }}
              aria-hidden="true"
            />
          ))}
          <Reveal>
            <h2>
              Your next project deserves a <span className="lp-grad-text">room, not a repo invite</span>
            </h2>
            <p>
              Free to start. One link to share. Nothing to install.
            </p>
            <div className="lp-hero-ctas">
              <button className="lp-btn-primary lp-btn-lg" onClick={() => navigate("/signup")}>
                Create your first room <ArrowRight size={18} />
              </button>
              <Link to="/signin" className="lp-btn-ghost lp-btn-lg">I already have an account</Link>
            </div>
          </Reveal>
        </section>

        {/* ---------- footer ---------- */}
        <footer className="lp-footer">
          <div className="lp-footer-grid">
            <div className="lp-footer-brand">
              <Link to="/" className="lp-nav-logo">
                <img src="/logo-dark.png" alt="Kódikos logo" />
                <span>Kódikos</span>
              </Link>
              <p>
                The real-time collaborative code editor for teams, classrooms,
                and interviews. Built with ❤️ for developers.
              </p>
            </div>

            <div>
              <h4>Product</h4>
              <ul>
                <li><a href="#features">Features</a></li>
                <li><a href="#how">How it works</a></li>
                <li><Link to="/community">Community</Link></li>
                <li><Link to="/home">Join a room</Link></li>
              </ul>
            </div>

            <div>
              <h4>Account</h4>
              <ul>
                <li><Link to="/signup">Sign up</Link></li>
                <li><Link to="/signin">Log in</Link></li>
                <li><Link to="/dashboard">Dashboard</Link></li>
              </ul>
            </div>

            <div>
              <h4>Rooms</h4>
              <ul>
                <li><Link to="/home">HTML / CSS / JS</Link></li>
                <li><Link to="/home">React Studio</Link></li>
                <li><Link to="/home">Python</Link></li>
                <li><Link to="/home">C & C++</Link></li>
              </ul>
            </div>
          </div>

          <div className="lp-footer-bottom">
            <span>© 2026 Kódikos — Built for collaborative learning & building.</span>
            <div className="lp-socials">
              <a href="https://github.com/" aria-label="GitHub" target="_blank" rel="noreferrer">
                <GithubIcon />
              </a>
              <a href="https://linkedin.com/" aria-label="LinkedIn" target="_blank" rel="noreferrer">
                <LinkedinIcon />
              </a>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
};

export default LandingPage;
