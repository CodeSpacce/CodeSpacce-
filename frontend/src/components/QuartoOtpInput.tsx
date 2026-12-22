import { ArrowRight, Lock } from 'lucide-react';
import {
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import type { OtpVerificationResult } from '../types/auth';
import { usePrimaryHover } from './AuthShell';
import '../styles/quarto-otp.css';

export type { OtpVerificationResult };

const OTP_LENGTH = 4;
const FOLD_GAP_X = 0.75;
const FOLD_GAP_Y = 0.45;
const QUARTO_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const MOTE_COUNT = 18;
const WIRE_POSITIONS = ['top', 'left', 'right', 'bottom'] as const;

type OtpState = 'idle' | 'filling' | 'checking' | 'error' | 'ok';

interface DigitAnimationDelta {
  i: number;
  prev: string;
  next: string;
  delay: number;
}

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

interface QuartoOtpInputProps {
  email?: string;
  demoCode?: string;
  isBackendMode?: boolean;
  checkMs?: number;
  onVerify: (code: string) => Promise<OtpVerificationResult> | OtpVerificationResult;
  onVerifiedComplete?: (code: string) => void;
  resendSection?: ReactNode;
}

export default function QuartoOtpInput({
  email,
  demoCode = '8402',
  isBackendMode = false,
  checkMs = 450,
  onVerify,
  onVerifiedComplete,
  resendSection,
}: QuartoOtpInputProps) {
  const setPrimaryHover = usePrimaryHover();
  const baseId = useId();
  const reducedMotion = usePrefersReducedMotion();

  const [digits, setDigits] = useState<string[]>(() => Array.from({ length: OTP_LENGTH }, () => ''));
  const [status, setStatus] = useState<OtpState>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [wired, setWired] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const digitsRef = useRef<string[]>(digits);
  const statusRef = useRef<OtpState>('idle');
  const runIdRef = useRef(0);
  const pendingAnimationsRef = useRef<DigitAnimationDelta[]>([]);
  const activeWaapiRef = useRef<Animation[]>([]);
  const timersRef = useRef<number[]>([]);
  const suppressFocusRedirectRef = useRef(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const burstRef = useRef<HTMLDivElement>(null);
  const continueBtnRef = useRef<HTMLButtonElement>(null);
  const slotRefs = useRef<(HTMLLabelElement | null)[]>([]);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const winRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const digitElRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const glowRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const sparkRefs = useRef<(SVGSVGElement | null)[]>([]);
  const arcRefs = useRef<(SVGRectElement | null)[]>([]);
  const wireRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const updateStatus = useCallback((next: OtpState) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const scheduleTimer = useCallback((cb: () => void, ms: number) => {
    const id = window.setTimeout(cb, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const sleep = useCallback(
    (ms: number) =>
      new Promise<void>((resolve) => {
        scheduleTimer(resolve, ms);
      }),
    [scheduleTimer]
  );

  const animateEl = useCallback(
    (
      el: Element | null | undefined,
      keyframes: Keyframe[] | PropertyIndexedKeyframes,
      options: KeyframeAnimationOptions
    ) => {
      if (!el || typeof el.animate !== 'function') return null;
      const anim = el.animate(keyframes, options);
      activeWaapiRef.current.push(anim);
      return anim;
    },
    []
  );

  const announce = useCallback((message: string) => {
    setLiveAnnouncement('');
    window.requestAnimationFrame(() => setLiveAnnouncement(message));
  }, []);

  const commitDigits = useCallback((nextDigits: string[], deltas: DigitAnimationDelta[]) => {
    digitsRef.current = nextDigits;
    pendingAnimationsRef.current.push(...deltas);
    setDigits(nextDigits);
  }, []);

  const firstEmptyIndex = useCallback(() => {
    const idx = digitsRef.current.findIndex((d) => !d);
    return idx === -1 ? OTP_LENGTH - 1 : idx;
  }, []);

  const focusSlot = useCallback((index: number) => {
    const clamped = Math.max(0, Math.min(OTP_LENGTH - 1, index));
    const input = inputRefs.current[clamped];
    if (input) {
      input.focus({ preventScroll: true });
      input.select();
    }
  }, []);

  const traceSlotSpark = useCallback(
    (index: number, delay = 0, duration = 700) => {
      animateEl(
        arcRefs.current[index],
        [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
        { duration, delay, easing: 'cubic-bezier(0.35, 0, 0.15, 1)' }
      );
      animateEl(
        sparkRefs.current[index],
        [
          { opacity: 0, offset: 0 },
          { opacity: 1, offset: 0.1 },
          { opacity: 1, offset: 0.78 },
          { opacity: 0, offset: 1 },
        ],
        { duration: duration + 60, delay, easing: 'linear' }
      );
    },
    [animateEl]
  );

  // Per-digit entry/exit animations
  useLayoutEffect(() => {
    const queued = pendingAnimationsRef.current;
    pendingAnimationsRef.current = [];
    if (reducedMotion) return;

    for (const { i, prev, next, delay } of queued) {
      const winEl = winRefs.current[i];
      const digitEl = digitElRefs.current[i];

      if (prev && winEl && digitEl) {
        const ghost = digitEl.cloneNode(false) as HTMLSpanElement;
        ghost.textContent = prev;
        winEl.appendChild(ghost);
        const exitAnim = ghost.animate(
          [
            { transform: 'scale(1)', opacity: 1 },
            { transform: 'scale(0.7)', opacity: 0 },
          ],
          {
            duration: 200,
            delay,
            easing: 'cubic-bezier(0.5, 0, 0.75, 0)',
            fill: 'backwards',
          }
        );
        const removeGhost = () => ghost.remove();
        exitAnim.finished.then(removeGhost, removeGhost);
      }

      if (next) {
        animateEl(
          digitEl,
          [
            { transform: 'scale(1.35)', opacity: 0 },
            { transform: 'scale(1)', opacity: 1 },
          ],
          { duration: 360, delay, easing: QUARTO_EASE, fill: 'backwards' }
        );
        animateEl(
          glowRefs.current[i],
          [
            { transform: 'scale(0.88)', opacity: 0 },
            { transform: 'scale(1.04)', opacity: 0.85, offset: 0.42 },
            { transform: 'scale(1.2)', opacity: 0 },
          ],
          { duration: 640, delay: delay + 30, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' }
        );
        traceSlotSpark(i, delay);
      }
    }
  }, [digits, reducedMotion, animateEl, traceSlotSpark]);

  const measureFoldGeometry = useCallback(() => {
    const wrap = wrapRef.current;
    const slots = slotRefs.current;
    if (!wrap || slots.length < OTP_LENGTH || slots.some((el) => !el)) return null;

    const rects = slots.map((el) => el!.getBoundingClientRect());
    const box = wrap.getBoundingClientRect();
    const w = rects[0].width;
    const h = rects[0].height;
    const gx = w * FOLD_GAP_X;
    const gy = h * FOLD_GAP_Y;
    const centerX = (rects[0].left + rects[OTP_LENGTH - 1].right) / 2;
    const centerY = rects[0].top + h / 2;
    const colX = [centerX - (w + gx) / 2, centerX + (w + gx) / 2];
    const rowY = [centerY - (h + gy) / 2, centerY + (h + gy) / 2];
    const gridTargets = [
      [colX[0], rowY[0]],
      [colX[0], rowY[1]],
      [colX[1], rowY[0]],
      [colX[1], rowY[1]],
    ];

    return {
      w,
      h,
      gx,
      gy,
      colX,
      rowY,
      box,
      toGrid: rects.map((r, idx) => [
        roundTwo(gridTargets[idx][0] - (r.left + r.width / 2)),
        roundTwo(gridTargets[idx][1] - (r.top + r.height / 2)),
      ]),
      toCenter: rects.map((r) => [
        roundTwo(centerX - (r.left + r.width / 2)),
        roundTwo(centerY - (r.top + r.height / 2)),
      ]),
    };
  }, []);

  // Signature Quarto 2x2 fold -> wire trace -> center tile collapse choreography
  const playFoldSequence = useCallback(
    async (runId: number) => {
      const geo = measureFoldGeometry();
      if (!geo) return;

      const slots = slotRefs.current;
      const barThickness = 3;
      const placeBar = (
        bar: HTMLSpanElement | null,
        left: number,
        top: number,
        width: number,
        height: number,
        origin: string
      ) => {
        if (!bar) return;
        bar.style.left = `${roundTwo(left - geo.box.left)}px`;
        bar.style.top = `${roundTwo(top - geo.box.top)}px`;
        bar.style.width = `${roundTwo(width)}px`;
        bar.style.height = `${roundTwo(height)}px`;
        bar.style.transformOrigin = origin;
      };

      const [topBar, leftBar, rightBar, bottomBar] = wireRefs.current;
      placeBar(topBar, geo.colX[0] + geo.w / 2, geo.rowY[0] - barThickness / 2, geo.gx, barThickness, 'left center');
      placeBar(bottomBar, geo.colX[0] + geo.w / 2, geo.rowY[1] - barThickness / 2, geo.gx, barThickness, 'left center');
      placeBar(leftBar, geo.colX[0] - barThickness / 2, geo.rowY[0] + geo.h / 2, barThickness, geo.gy, 'center top');
      placeBar(rightBar, geo.colX[1] - barThickness / 2, geo.rowY[0] + geo.h / 2, barThickness, geo.gy, 'center top');

      slots.forEach((slot, idx) => {
        animateEl(
          slot,
          [
            { transform: 'translate3d(0, 0, 0) scale(1)' },
            {
              transform: `translate3d(${roundTwo(geo.toGrid[idx][0] * 0.55)}px, ${roundTwo(geo.toGrid[idx][1] * 0.55)}px, 0) scale(0.96)`,
              offset: 0.5,
            },
            {
              transform: `translate3d(${geo.toGrid[idx][0]}px, ${geo.toGrid[idx][1]}px, 0) scale(1)`,
            },
          ],
          { duration: 720, delay: idx * 45, easing: QUARTO_EASE, fill: 'forwards' }
        );
      });

      await sleep(820);
      if (runId !== runIdRef.current) return;

      slots.forEach((_, idx) => traceSlotSpark(idx, idx * 55, 720));

      const drawBar = (bar: HTMLSpanElement | null, axis: 'x' | 'y', delay: number) =>
        animateEl(
          bar,
          [
            { opacity: 1, transform: axis === 'x' ? 'scaleX(0)' : 'scaleY(0)' },
            { opacity: 1, transform: axis === 'x' ? 'scaleX(1)' : 'scaleY(1)' },
          ],
          { duration: 420, delay, easing: QUARTO_EASE, fill: 'both' }
        );

      drawBar(topBar, 'x', 0);
      drawBar(leftBar, 'y', 70);
      drawBar(rightBar, 'y', 70);
      drawBar(bottomBar, 'x', 140);

      await sleep(700);
      if (runId !== runIdRef.current) return;

      setWired(true);
      glowRefs.current.forEach((glow) => {
        animateEl(
          glow,
          [
            { transform: 'scale(0.9)', opacity: 0 },
            { transform: 'scale(1.15)', opacity: 0.9, offset: 0.4 },
            { transform: 'scale(1.35)', opacity: 0 },
          ],
          { duration: 520, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' }
        );
      });

      await sleep(520);
      if (runId !== runIdRef.current) return;

      slots.forEach((slot, idx) => {
        const midX = roundTwo((geo.toGrid[idx][0] + geo.toCenter[idx][0]) / 2);
        const midY = roundTwo((geo.toGrid[idx][1] + geo.toCenter[idx][1]) / 2);
        animateEl(
          slot,
          [
            {
              transform: `translate3d(${geo.toGrid[idx][0]}px, ${geo.toGrid[idx][1]}px, 0) scale(1)`,
              opacity: 1,
            },
            {
              transform: `translate3d(${midX}px, ${midY}px, 0) scale(0.74)`,
              opacity: 1,
              offset: 0.55,
            },
            {
              transform: `translate3d(${geo.toCenter[idx][0]}px, ${geo.toCenter[idx][1]}px, 0) scale(0.3)`,
              opacity: 0,
            },
          ],
          {
            duration: 520,
            delay: idx * 26,
            easing: 'cubic-bezier(0.55, 0, 0.2, 1)',
            fill: 'forwards',
          }
        );
      });

      winRefs.current.forEach((winEl) => {
        animateEl(winEl, [{ opacity: 1 }, { opacity: 0 }], {
          duration: 240,
          easing: 'linear',
          fill: 'forwards',
        });
      });

      wireRefs.current.forEach((bar, idx) => {
        animateEl(
          bar,
          [
            { opacity: 1, transform: 'scale(1)' },
            {
              opacity: 0,
              transform: idx === 0 || idx === 3 ? 'scaleX(0.2)' : 'scaleY(0.2)',
            },
          ],
          { duration: 300, easing: 'cubic-bezier(0.55, 0, 0.2, 1)', fill: 'forwards' }
        );
      });

      await sleep(470);
    },
    [animateEl, measureFoldGeometry, sleep, traceSlotSpark]
  );

  const emitBurstMotes = useCallback(() => {
    const burst = burstRef.current;
    if (!burst) return;

    for (let i = 0; i < MOTE_COUNT; i += 1) {
      const mote = document.createElement('span');
      mote.className = 'qo-mote';
      if (i % 3 === 0) mote.classList.add('qo-mote--sm');
      if (i % 5 === 0) mote.classList.add('qo-mote--lg');
      if (i % 4 === 1) mote.classList.add('qo-mote--pale');
      burst.appendChild(mote);

      const angle = (i / MOTE_COUNT) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const dist = 74 + Math.random() * 76;
      const at = (progress: number, drop: number) =>
        `translate(${roundTwo(Math.cos(angle) * dist * progress)}px, ${roundTwo(Math.sin(angle) * dist * progress + drop)}px)`;

      const anim = animateEl(
        mote,
        [
          { transform: 'translate(0, 0) scale(0.2)', opacity: 0, offset: 0 },
          { transform: `${at(0.36, 0)} scale(1)`, opacity: 1, offset: 0.2 },
          { transform: `${at(0.72, 8)} scale(0.9)`, opacity: 0.95, offset: 0.58 },
          { transform: `${at(1, 18)} scale(0.4)`, opacity: 0, offset: 1 },
        ],
        {
          duration: 1100 + Math.random() * 420,
          delay: 60 + Math.random() * 130,
          easing: 'cubic-bezier(0.12, 0.75, 0.28, 1)',
        }
      );

      const cleanup = () => mote.remove();
      if (anim) {
        anim.finished.then(cleanup, cleanup);
      } else {
        cleanup();
      }
    }
  }, [animateEl]);

  const resetAll = useCallback(
    (refocus: boolean) => {
      runIdRef.current += 1;
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      activeWaapiRef.current.forEach((anim) => anim.cancel());
      activeWaapiRef.current = [];
      pendingAnimationsRef.current = [];
      burstRef.current?.replaceChildren();

      const empty = Array.from({ length: OTP_LENGTH }, () => '');
      digitsRef.current = empty;
      setDigits(empty);
      setWired(false);
      setErrorMessage('');
      updateStatus('idle');
      setLiveAnnouncement('');

      if (refocus) {
        window.requestAnimationFrame(() => focusSlot(0));
      }
    },
    [focusSlot, updateStatus]
  );

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      timersRef.current.forEach((id) => window.clearTimeout(id));
      activeWaapiRef.current.forEach((anim) => anim.cancel());
    };
  }, []);

  useEffect(() => {
    const onResize = () => {
      if (statusRef.current === 'checking') {
        resetAll(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [resetAll]);

  useEffect(() => {
    if (status === 'ok') {
      const id = window.setTimeout(
        () => continueBtnRef.current?.focus({ preventScroll: true }),
        reducedMotion ? 0 : 520
      );
      return () => window.clearTimeout(id);
    }
    if (status === 'error') {
      focusSlot(firstEmptyIndex());
    }
  }, [status, reducedMotion, focusSlot, firstEmptyIndex]);

  const runVerification = useCallback(
    async (code: string) => {
      setPrimaryHover(false);
      updateStatus('checking');
      setErrorMessage('');
      announce('Checking your verification code.');
      const runId = ++runIdRef.current;

      let result: OtpVerificationResult;
      try {
        const [verified] = await Promise.all([
          Promise.resolve(onVerify(code)),
          sleep(reducedMotion ? 160 : checkMs),
        ]);
        result = verified;
      } catch (error) {
        if (runId !== runIdRef.current) return;
        updateStatus('error');
        const msg =
          error instanceof Error && error.message
            ? error.message
            : 'Unable to verify the code right now. Please try again.';
        setErrorMessage(msg);
        announce(msg);
        return;
      }

      if (runId !== runIdRef.current) return;

      if (!result.valid) {
        updateStatus('error');
        const msg =
          result.error ||
          (isBackendMode
            ? 'Invalid verification code. Please check the code and try again.'
            : `That code didn't match. Enter demo code ${demoCode} to test verification.`);
        setErrorMessage(msg);
        announce(msg);
        return;
      }

      if (!reducedMotion) {
        await playFoldSequence(runId);
        if (runId !== runIdRef.current) return;
      }

      updateStatus('ok');
      announce(isBackendMode ? 'Email verification complete.' : 'Demo verification complete.');
      if (!reducedMotion) {
        emitBurstMotes();
      }

      scheduleTimer(
        () => {
          onVerifiedComplete?.(code);
        },
        reducedMotion ? 350 : 1200
      );
    },
    [
      announce,
      checkMs,
      demoCode,
      emitBurstMotes,
      isBackendMode,
      onVerifiedComplete,
      onVerify,
      playFoldSequence,
      reducedMotion,
      scheduleTimer,
      setPrimaryHover,
      sleep,
      updateStatus,
    ]
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (statusRef.current === 'checking' || statusRef.current === 'ok') return;

    const code = digitsRef.current.join('');
    if (digitsRef.current.some((d) => !d) || code.length < OTP_LENGTH) {
      updateStatus('error');
      const msg = 'Please enter all 4 digits of the verification code.';
      setErrorMessage(msg);
      announce(msg);
      focusSlot(firstEmptyIndex());
      return;
    }

    void runVerification(code);
  };

  const clearErrorForEditing = useCallback(
    (clearAllDigits: boolean) => {
      if (statusRef.current !== 'error') return false;
      setErrorMessage('');
      if (clearAllDigits) {
        commitDigits(Array.from({ length: OTP_LENGTH }, () => ''), []);
      }
      updateStatus('filling');
      return clearAllDigits;
    },
    [commitDigits, updateStatus]
  );

  const distributeDigits = useCallback(
    (rawDigits: string, startIndex: number) => {
      const incoming = rawDigits.slice(0, OTP_LENGTH).split('');
      const start = incoming.length >= OTP_LENGTH ? 0 : startIndex;
      const next = [...digitsRef.current];
      const deltas: DigitAnimationDelta[] = [];

      let idx = start;
      for (const ch of incoming) {
        if (idx >= OTP_LENGTH) break;
        deltas.push({ i: idx, prev: next[idx], next: ch, delay: (idx - start) * 60 });
        next[idx] = ch;
        idx += 1;
      }

      commitDigits(next, deltas);
      updateStatus('filling');
      focusSlot(Math.min(idx, OTP_LENGTH - 1));
    },
    [commitDigits, focusSlot, updateStatus]
  );

  const handleSlotChange = (index: number, rawValue: string) => {
    const wasAllCleared = clearErrorForEditing(false);
    const prev = wasAllCleared ? '' : digitsRef.current[index];
    const cleaned = rawValue.replace(/\D/g, '');

    if (!cleaned) {
      if (prev) {
        commitDigits(
          digitsRef.current.map((d, i) => (i === index ? '' : d)),
          [{ i: index, prev, next: '', delay: 0 }]
        );
      }
      updateStatus('filling');
      return;
    }

    let token = cleaned;
    if (prev && cleaned.length === prev.length + 1) {
      token = cleaned.startsWith(prev) ? cleaned.slice(prev.length) : cleaned.slice(0, 1);
    }

    if (token.length > 1) {
      distributeDigits(token, wasAllCleared ? 0 : index);
      return;
    }

    const targetIdx = wasAllCleared ? 0 : index;
    const next = digitsRef.current.map((d, i) => (i === targetIdx ? token : d));
    commitDigits(next, [{ i: targetIdx, prev, next: token, delay: 0 }]);
    updateStatus('filling');

    if (targetIdx < OTP_LENGTH - 1) {
      const nextEmptyAfter = next.findIndex((d, i) => i > targetIdx && !d);
      const anyEmpty = next.findIndex((d) => !d);
      focusSlot(nextEmptyAfter !== -1 ? nextEmptyAfter : anyEmpty !== -1 ? anyEmpty : targetIdx + 1);
    }
  };

  const clearDigitAt = (index: number) => {
    const prev = digitsRef.current[index];
    if (!prev) return;
    commitDigits(
      digitsRef.current.map((d, i) => (i === index ? '' : d)),
      [{ i: index, prev, next: '', delay: 0 }]
    );
  };

  const handleSlotKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    switch (event.key) {
      case 'Backspace': {
        event.preventDefault();
        clearErrorForEditing(false);
        if (digitsRef.current[index]) {
          clearDigitAt(index);
        } else if (index > 0) {
          clearDigitAt(index - 1);
          focusSlot(index - 1);
        }
        updateStatus('filling');
        break;
      }
      case 'Delete': {
        event.preventDefault();
        clearErrorForEditing(false);
        clearDigitAt(index);
        updateStatus('filling');
        break;
      }
      case 'ArrowLeft': {
        event.preventDefault();
        focusSlot(index - 1);
        break;
      }
      case 'ArrowRight': {
        event.preventDefault();
        focusSlot(index + 1);
        break;
      }
      case 'Home': {
        event.preventDefault();
        focusSlot(0);
        break;
      }
      case 'End': {
        event.preventDefault();
        focusSlot(firstEmptyIndex());
        break;
      }
      default:
        break;
    }
  };

  const handleSlotPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '');
    if (!pasted) return;
    event.preventDefault();
    const wasCleared = clearErrorForEditing(false);
    distributeDigits(pasted, wasCleared ? 0 : index);
  };

  const handleSlotFocus = (index: number) => {
    inputRefs.current[index]?.select();
    const emptyIdx = firstEmptyIndex();
    if (!suppressFocusRedirectRef.current && !digitsRef.current.every(Boolean) && index > emptyIdx) {
      suppressFocusRedirectRef.current = true;
      focusSlot(emptyIdx);
      window.requestAnimationFrame(() => {
        suppressFocusRedirectRef.current = false;
      });
    }
  };

  const isLocked = status === 'checking' || status === 'ok';
  const titleId = `${baseId}-title`;
  const helpId = `${baseId}-help`;
  const errorId = `${baseId}-err`;

  return (
    <section
      className="qo cs-rise cs-delay-1 relative mx-auto w-full max-w-[430px]"
      data-state={status}
      data-wired={wired ? '' : undefined}
      data-reduced={reducedMotion ? '' : undefined}
      aria-labelledby={titleId}
    >
      <span className="qo-grabber" aria-hidden="true" />

      <form className="qo-form" onSubmit={handleSubmit} noValidate>
        <h1 className="qo-title" id={titleId}>
          <span className="qo-swap qo-swap--idle">Verify your email</span>
          <span className="qo-swap qo-swap--ok" aria-hidden={status !== 'ok'}>
            Verified successfully
          </span>
        </h1>

        <p className="qo-sub">
          <span className="qo-swap qo-swap--idle">
            {email ? (
              isBackendMode ? (
                <>
                  Enter the 4-digit verification code sent to <b>{email}</b>.
                </>
              ) : (
                <>
                  A 4-digit verification code is required for <b>{email}</b>.
                </>
              )
            ) : isBackendMode ? (
              <>Enter the 4-digit verification code sent to your email address.</>
            ) : (
              <>A 4-digit verification code is required to complete your demo setup.</>
            )}
          </span>
          <span className="qo-swap qo-swap--ok" aria-hidden={status !== 'ok'}>
            {isBackendMode
              ? 'Email verified. Redirecting to dashboard...'
              : 'Demo verification complete. Redirecting to dashboard...'}
          </span>
        </p>

        <div ref={wrapRef} className="qo-wrap">
          <div className="qo-wire" aria-hidden="true">
            {WIRE_POSITIONS.map((side, index) => (
              <span
                key={side}
                ref={(el) => {
                  wireRefs.current[index] = el;
                }}
                className="qo-bar"
              />
            ))}
          </div>

          <div
            className="qo-code"
            role="group"
            aria-labelledby={titleId}
            aria-describedby={`${helpId} ${errorId}`}
          >
            {digits.map((digit, index) => (
              <label
                key={index}
                ref={(el) => {
                  slotRefs.current[index] = el;
                }}
                className="qo-slot"
                data-filled={digit ? '' : undefined}
              >
                <span className="sr-only">
                  Digit {index + 1} of {OTP_LENGTH}
                </span>

                <input
                  ref={(el) => {
                    inputRefs.current[index] = el;
                  }}
                  className="qo-input"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  aria-label={`Digit ${index + 1} of ${OTP_LENGTH}`}
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  enterKeyHint="done"
                  value={digit}
                  disabled={isLocked}
                  aria-invalid={status === 'error' ? true : undefined}
                  onChange={(e) => handleSlotChange(index, e.target.value)}
                  onKeyDown={(e) => handleSlotKeyDown(index, e)}
                  onPaste={(e) => handleSlotPaste(index, e)}
                  onFocus={() => handleSlotFocus(index)}
                />

                <span
                  ref={(el) => {
                    winRefs.current[index] = el;
                  }}
                  className="qo-win"
                  aria-hidden="true"
                >
                  <span
                    ref={(el) => {
                      digitElRefs.current[index] = el;
                    }}
                    className="qo-digit"
                  >
                    {digit}
                  </span>
                </span>

                <span
                  ref={(el) => {
                    glowRefs.current[index] = el;
                  }}
                  className="qo-glow"
                  aria-hidden="true"
                />

                <svg
                  ref={(el) => {
                    sparkRefs.current[index] = el;
                  }}
                  className="qo-spark"
                  viewBox="0 0 64 64"
                  aria-hidden="true"
                  focusable="false"
                >
                  <rect
                    ref={(el) => {
                      arcRefs.current[index] = el;
                    }}
                    className="qo-arc"
                    x="1"
                    y="1"
                    width="62"
                    height="62"
                    rx="15"
                    pathLength={1}
                    strokeLinecap="round"
                  />
                </svg>
              </label>
            ))}
          </div>

          <div className="qo-seal" aria-hidden="true">
            <span className="qo-ring" />
            <span className="qo-ring qo-ring--wide" />
            <span className="qo-tile">
              <span className="qo-sheen" />
              <svg viewBox="0 0 40 40" fill="none" focusable="false">
                <path
                  className="qo-check"
                  d="M11 20.5 L17.5 27 L29 15"
                  pathLength={1}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </div>

          <div ref={burstRef} className="qo-burst" aria-hidden="true" />
        </div>

        <p className="qo-err" id={errorId} role={status === 'error' ? 'alert' : undefined}>
          {status === 'error' ? errorMessage : ''}
        </p>

        <div className="qo-actions">
          <div className="qo-foot" id={helpId} aria-hidden={status === 'ok'}>
            <p className="text-xs text-[var(--qo-muted)]">
              {isBackendMode ? (
                'Four digits. You can paste the whole code into any box.'
              ) : (
                <>
                  <span className="sr-only">
                    Four digits. You can paste the whole code into any box.{' '}
                  </span>
                  Frontend demo only — use code <b className="tracking-wider">{demoCode}</b> (no email
                  sent)
                </>
              )}
            </p>

            <button
              type="submit"
              disabled={isLocked}
              onPointerEnter={() => setPrimaryHover(true)}
              onPointerLeave={() => setPrimaryHover(false)}
              className="cs-primary disabled:cursor-not-allowed disabled:opacity-70"
            >
              <span>{status === 'checking' ? 'Verifying...' : 'Verify'}</span>
              <ArrowRight className="cs-arrow" aria-hidden="true" />
            </button>

            {resendSection}
          </div>

          <div className="qo-done" inert={status !== 'ok'}>
            <span className="qo-secure">
              <Lock className="h-4 w-4" aria-hidden="true" strokeWidth={2} />
              {isBackendMode ? 'Email verified securely' : 'Demo verification complete'}
            </span>

            <button
              ref={continueBtnRef}
              type="button"
              onClick={() => onVerifiedComplete?.(digitsRef.current.join(''))}
              onPointerEnter={() => setPrimaryHover(true)}
              onPointerLeave={() => setPrimaryHover(false)}
              className="cs-primary"
            >
              <span>Continue to Dashboard</span>
              <ArrowRight className="cs-arrow" aria-hidden="true" />
            </button>
          </div>
        </div>
      </form>

      <p className="sr-only" role="status" aria-live="polite">
        {liveAnnouncement}
      </p>
    </section>
  );
}
