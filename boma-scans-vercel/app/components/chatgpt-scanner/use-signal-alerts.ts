"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { submitScannerPairs } from "@/app/lib/chatgpt-scanner/whale-handoff";
import { toast } from "sonner";
import type { ScannerRow } from "@/app/lib/chatgpt-scanner/market";
import { getMediumRiskShortlist } from "@/app/lib/chatgpt-scanner/recommendations";
import { emptySignalLedger, parseSignalLedger, playSetupChime, reconcileSignals, SIGNAL_STORAGE_KEY, SOUND_STORAGE_KEY, signalScope, type SignalLedger } from "@/app/lib/chatgpt-scanner/signal-alerts";

export function useSignalAlerts({rows, equity, live, scanAt, scope, now, onOpen}: {
  rows: ScannerRow[]; equity: number; live: boolean; scanAt: number | null;
  scope: string; now: number; onOpen: () => void;
}) {
  const [whaleHandoffStatus, setWhaleHandoffStatus] = useState("");
  const handoffRef = useRef({ generation: "", seen: new Set<string>(), analysed: 0, sent: 0, excluded: 0 });
  const handoffQueue = useRef(Promise.resolve());
  const [ledger, setLedger] = useState<SignalLedger>(emptySignalLedger);
  const ledgerRef = useRef<SignalLedger>(emptySignalLedger());
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const [soundError, setSoundError] = useState("");
  const [volume, setVolume] = useState(0.35);
  const contextRef = useRef<AudioContext | null>(null);
  const lastChime = useRef(0);
  const picks = useMemo(() => getMediumRiskShortlist(rows.filter(row => signalScope(row) === scope), equity, live, rows.length, now), [rows, equity, live, scope, now]);

  const saveLedger = useCallback((next: SignalLedger) => {
    ledgerRef.current = next;
    setLedger(next);
    try { localStorage.setItem(SIGNAL_STORAGE_KEY, JSON.stringify(next)); setStorageError(false); }
    catch { setStorageError(true); }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const next = parseSignalLedger(localStorage.getItem(SIGNAL_STORAGE_KEY));
        ledgerRef.current = next;
        setLedger(next);
        const preferences = JSON.parse(localStorage.getItem(SOUND_STORAGE_KEY) ?? "{}");
        setSoundEnabled(preferences.enabled === true);
        if (Number.isFinite(preferences.volume)) setVolume(Math.min(1, Math.max(0, preferences.volume)));
      } catch { setStorageError(true); }
      setStorageReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    try { localStorage.setItem(SOUND_STORAGE_KEY, JSON.stringify({enabled: soundEnabled, volume})); }
    catch { /* The current tab can still show and sound alerts. */ }
  }, [storageReady, soundEnabled, volume]);

  useEffect(() => () => {
    const context = contextRef.current;
    if (context) {context.onstatechange = null; void context.close().catch(() => {});}
  }, []);

  useEffect(() => {
    if (!storageReady || !live || !scanAt || now < scanAt) return;
    const timer = window.setTimeout(() => {
      const result = reconcileSignals(ledgerRef.current, picks, scope, scanAt, now);
      if (result.ledger === ledgerRef.current) return;
      saveLedger(result.ledger);
      if (!result.added.length) return;
      toast.success("🔔 " + result.added.length + " entry-ready setup" + (result.added.length === 1 ? "" : "s"), {
        description: result.added.slice(0, 3).map(item => (item.side === "LONG" ? "🟢 " : "🔴 ") + item.symbol + " · " + item.grade).join("  "),
        action: {label: "View notifications", onClick: onOpen}, duration: 9000,
      });
      if (soundEnabled && contextRef.current && now - lastChime.current >= 10_000) {
        try { if (playSetupChime(contextRef.current, volume)) lastChime.current = now; }
        catch { setSoundError("Sound could not play. Tap Enable sound or Test sound again."); setSoundReady(false); }
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [storageReady, live, scanAt, picks, scope, now, soundEnabled, volume, saveLedger, onOpen]);

  useEffect(() => {
    if (!storageReady || !live || !scanAt || now < scanAt) return;
    const generation = scope + ":" + scanAt;
    if (handoffRef.current.generation !== generation) handoffRef.current = { generation, seen: new Set(), analysed: 0, sent: 0, excluded: 0 };
    const pending = picks.map(pick => ({ symbol: pick.row.symbol, side: pick.row.bias }))
      .filter((candidate): candidate is { symbol: string; side: "LONG" | "SHORT" } => candidate.side === "LONG" || candidate.side === "SHORT")
      .filter(candidate => !handoffRef.current.seen.has(candidate.symbol + ":" + candidate.side));
    if (!pending.length) {
      if (!handoffRef.current.seen.size) {
        const timer = window.setTimeout(() => setWhaleHandoffStatus("No qualified entry-ready scanner pairs to send to Whale System 2."), 0);
        return () => window.clearTimeout(timer);
      }
      return;
    }
    const timer = window.setTimeout(() => {
      for (const candidate of pending) handoffRef.current.seen.add(candidate.symbol + ":" + candidate.side);
      setWhaleHandoffStatus("Sending " + pending.length + " scanner pair(s) to Whale System 2...");
      handoffQueue.current = handoffQueue.current.then(async () => {
        if (handoffRef.current.generation !== generation) return;
        const result = await submitScannerPairs(pending);
        if (handoffRef.current.generation !== generation) return;
        const state = handoffRef.current;
        state.analysed += result.analysed; state.sent += result.sent; state.excluded += result.excluded;
        setWhaleHandoffStatus("Whale analysed " + state.analysed + " | Telegram sent " + state.sent + " | Non-entry/opposing results " + state.excluded +
          (result.errors.length ? " | " + result.errors.join(" ") : ""));
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [storageReady, live, scanAt, scope, now, picks]);

  async function enableSound() {
    try {
      const AudioConstructor = window.AudioContext ?? (window as Window & {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
      if (!AudioConstructor) throw new Error("This browser does not support alert audio.");
      let context = contextRef.current;
      if (!context || context.state === "closed") {
        context = new AudioConstructor();
        contextRef.current = context;
        context.onstatechange = () => setSoundReady(context?.state === "running");
      }
      await context.resume();
      if (context.state !== "running") throw new Error("Audio is paused by the browser. Try Enable sound again.");
      setSoundEnabled(true);
      setSoundReady(true);
      setSoundError("");
      playSetupChime(context, volume);
    } catch (error) {
      setSoundReady(false);
      setSoundError(error instanceof Error ? error.message : "Audio could not be activated.");
    }
  }

  function toggleSound() {
    if (soundEnabled && soundReady) {
      setSoundEnabled(false);
      setSoundReady(false);
      void contextRef.current?.suspend().catch(() => {});
    } else void enableSound();
  }

  function markRead(id?: string) {
    const readAt = Date.now();
    saveLedger({...ledgerRef.current, notifications: ledgerRef.current.notifications.map(item => (!id || item.id === id) && !item.readAt ? {...item, readAt} : item)});
  }

  return {whaleHandoffStatus, picks, notifications: ledger.notifications, unread: ledger.notifications.filter(item => !item.readAt).length,
    soundEnabled, soundReady, soundError, volume, setVolume, toggleSound, testSound: enableSound,
    markRead, storageReady, storageError};
}
