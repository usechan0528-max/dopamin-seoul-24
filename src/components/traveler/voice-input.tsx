import { ensureAnonymousSession } from "@/lib/anonymous-session";
import { useEffect, useRef, useState } from "react";
import { translate as t, type Locale, type Label } from "./labels";

export function VoiceInput({
  locale,
  onText,
  onError,
  disabled,
}: {
  locale: Locale;
  onText: (text: string) => void;
  onError: (message: Label | "") => void;
  disabled: boolean;
}) {
  const [stage, setStage] = useState<
    "idle" | "starting" | "recording" | "sending"
  >("idle");
  const recorder = useRef<MediaRecorder | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = recorder.current;
      if (current?.state === "recording") current.stop();
      current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function start() {
    setStage("starting");
    onError("");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const current = new MediaRecorder(stream);
      recorder.current = current;
      const chunks: Blob[] = [];
      current.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      current.onstop = async () => {
        current.stream.getTracks().forEach((track) => track.stop());
        if (!mounted.current) return;
        setStage("sending");
        try {
          const body = new FormData();
          body.append(
            "audio",
            new Blob(chunks, { type: current.mimeType }),
            "recording",
          );
          body.append("locale", locale);
          await ensureAnonymousSession();
          const response = await fetch("/api/transcribe", {
            method: "POST",
            body,
          });
          const data = await response.json();
          if (
            !response.ok ||
            typeof data.text !== "string" ||
            !data.text.trim()
          )
            throw new Error();
          if (mounted.current) onText(data.text);
        } catch {
          if (mounted.current)
            onError("transcriptionError");
        } finally {
          if (mounted.current) setStage("idle");
        }
      };
      current.start();
      setStage("recording");
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      if (mounted.current) {
        onError("denied");
        setStage("idle");
      }
    }
  }

  const recording = stage === "recording";
  const action = t(locale, recording ? "stop" : stage === "idle" ? "voice" : "loading");
  return (
    <button
      aria-label={action}
      title={action}
      data-recording={recording}
      type="button"
      disabled={
        stage === "starting" ||
        stage === "sending" ||
        (disabled && stage !== "recording")
      }
      onClick={() =>
        stage === "recording" ? recorder.current?.stop() : void start()
      }
    >
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        {recording ? <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /> : <>
          <rect x="9" y="2.5" width="6" height="12" rx="3" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21m-3 0h6" />
        </>}
      </svg>
    </button>
  );
}
