import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useInstantLayoutTransition, useReducedMotion } from 'framer-motion';
import { Check, ChevronUp, Circle, Loader2, X } from 'lucide-react';
import PixelMascot from '../PixelMascot';
import RimLight from '../RimLight';
import CaretLight from '../motion/CaretLight';
import { KIND_DEFAULT_LABEL } from './processStage';
import './morphing-composer.css';

const MORPH_SPRING = { type: 'spring', stiffness: 380, damping: 32 };

export default function MorphingComposer({
  isRunning = false,
  stopping = false,
  stage = { label: 'Thinking…', orbState: 'thinking', stepIndex: 0, stepTotal: 0, events: [] },
  onStop,
  composerRef,
  glowState,
  hasText = false,
  mascotName = 'Orvyn',
  className = '',
  next = null,
  children,
}) {
  const prefersReduced = useReducedMotion();
  const [traceOpen, setTraceOpen] = useState(false);
  const [glintActive, setGlintActive] = useState(false);
  const growAtOnce = useInstantLayoutTransition();
  const prevRunningRef = useRef(isRunning);

  useEffect(() => {
    if (!isRunning) {
      setTraceOpen(false);
      setGlintActive(false);
    }
    if (!prevRunningRef.current && isRunning && !prefersReduced) {
      setGlintActive(true);
      const timer = setTimeout(() => setGlintActive(false), 210);
      prevRunningRef.current = isRunning;
      return () => clearTimeout(timer);
    }
    prevRunningRef.current = isRunning;
  }, [isRunning, prefersReduced]);

  useEffect(() => {
    if (!isRunning) return;
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if (traceOpen) {
        event.preventDefault();
        setTraceOpen(false);
        return;
      }
      if (stopping || !onStop) return;
      event.preventDefault();
      onStop();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isRunning, traceOpen, stopping, onStop]);

  const springTransition = prefersReduced ? { duration: 0 } : MORPH_SPRING;
  const events = Array.isArray(stage?.events) ? stage.events : [];
  const stepTotal = Math.max(0, Number(stage?.stepTotal) || 0);
  const stepIndex = Math.max(0, Number(stage?.stepIndex) || 0);
  const orbState = stage?.orbState || 'thinking';
  const label = stage?.label || 'Thinking…';

  return (
    <div className="orvyn-composer-shell">
      {/* The shape that leaves keeps morphing but takes no space, so the chat above never jumps. */}
      <AnimatePresence initial={false} mode="popLayout">
        {isRunning ? (
          <div key="pill" className="orvyn-process-pill-wrap">
            {traceOpen && (
              <motion.div
                role="region"
                aria-label="Process trace"
                className="orvyn-process-trace"
                initial={prefersReduced ? false : { opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={prefersReduced ? undefined : { opacity: 0, y: 6, scale: 0.98 }}
                transition={prefersReduced ? { duration: 0 } : { duration: 0.16 }}
              >
                <div className="orvyn-process-trace-header">
                  <span>Live activity</span>
                  {stepTotal > 0 && (
                    <span>
                      {Math.min(stepIndex, stepTotal)} / {stepTotal} steps
                    </span>
                  )}
                </div>
                {events.length > 0 ? (
                  <ul className="orvyn-process-trace-list">
                    {events.map((event, idx) => {
                      const eventLabel =
                        event.display?.label || KIND_DEFAULT_LABEL[event.kind] || 'Working…';
                      const done = event.state === 'completed';
                      const running = event.state === 'running';
                      return (
                        <li
                          key={event.sequence ?? idx}
                          className="orvyn-process-trace-item"
                          data-state={event.state}
                        >
                          {running ? (
                            <Loader2 size={12} className="animate-spin shrink-0" aria-hidden="true" />
                          ) : done ? (
                            <Check size={12} className="shrink-0" aria-hidden="true" />
                          ) : (
                            <Circle size={10} className="shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate">{eventLabel}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="orvyn-process-trace-empty">Waiting for tool activity…</p>
                )}
              </motion.div>
            )}

            <motion.div
              key="process-pill"
              layoutId={prefersReduced ? undefined : 'orvyn-composer-shell'}
              layout
              transition={springTransition}
              initial={prefersReduced ? false : { opacity: 0.9, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              data-testid="process-pill"
              data-state={orbState}
              className="orvyn-process-pill"
            >
              <RimLight shape="pill" lit />
              {glintActive && (
                <motion.span
                  className="orvyn-composer-glint"
                  aria-hidden="true"
                  initial={{ scaleX: 0, opacity: 0.9 }}
                  animate={{ scaleX: 1, opacity: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                />
              )}
              <PixelMascot size="pill" state={orbState} name={mascotName} />
              <button
                type="button"
                className="orvyn-pill-body"
                aria-expanded={traceOpen}
                aria-label="Toggle process trace"
                onClick={() => setTraceOpen((open) => !open)}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={label}
                    className="orvyn-pill-label"
                    initial={prefersReduced ? false : { opacity: 0, y: 4, filter: 'blur(5px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    exit={prefersReduced ? undefined : { opacity: 0, y: -4, filter: 'blur(5px)' }}
                    transition={prefersReduced ? { duration: 0 } : { duration: 0.18 }}
                  >
                    {label}
                  </motion.span>
                </AnimatePresence>
                {stepTotal > 0 && (
                  <span className="orvyn-pill-dots" data-testid="process-step-dots" aria-hidden="true">
                    {Array.from({ length: stepTotal }, (_, i) => {
                      const dotClass =
                        i < stepIndex ? 'is-done' : i === stepIndex ? 'is-active' : 'is-pending';
                      return <span key={i} className={`orvyn-pill-dot ${dotClass}`} />;
                    })}
                  </span>
                )}
                <ChevronUp
                  size={14}
                  className={`orvyn-pill-chevron ${traceOpen ? 'is-open' : ''}`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                className="orvyn-pill-stop"
                aria-label={stopping ? 'Stopping' : 'Stop'}
                title={stopping ? 'Stopping' : 'Stop'}
                disabled={stopping}
                onClick={() => onStop?.()}
              >
                {stopping ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                ) : (
                  <X size={14} aria-hidden="true" />
                )}
              </button>
            </motion.div>
          </div>
        ) : (
          <div key="card">
          <motion.div
            ref={composerRef}
            layoutId={prefersReduced ? undefined : 'orvyn-composer-shell'}
            layout
            transition={springTransition}
            // The spring is for the change from and to the pill. With every new line it would squeeze your words for a moment.
            onInputCapture={() => growAtOnce()}
            initial={prefersReduced ? false : { opacity: 0.94, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            data-glow={glowState}
            data-has-text={hasText ? '' : undefined}
            className={`orvyn-composer-card portal-glass-composer ${className}`.trim()}
          >
            <RimLight />
            <CaretLight />
            {children}
          </motion.div>
          </div>
        )}
      </AnimatePresence>
      {isRunning && next}
    </div>
  );
}