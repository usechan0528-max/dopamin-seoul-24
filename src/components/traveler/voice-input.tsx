import { ensureAnonymousSession } from "@/lib/anonymous-session";
import { useEffect, useRef, useState } from "react";
import { translate as t, type Locale } from "./labels";

export function VoiceInput({
  locale,
  onText,
  onError,
  disabled,
}: {
  locale: Locale;
  onText: (text: string) => void;
  onError: (message: string) => void;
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
            onError(t(locale, "error") + " " + t(locale, "retry"));
        } finally {
          if (mounted.current) setStage("idle");
        }
      };
      current.start();
      setStage("recording");
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      if (mounted.current) {
        onError(t(locale, "denied"));
        setStage("idle");
      }
    }
  }

  return (
    <button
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
      {t(
        locale,
        stage === "recording" ? "stop" : stage === "idle" ? "voice" : "loading",
      )}
    </button>
  );
}
