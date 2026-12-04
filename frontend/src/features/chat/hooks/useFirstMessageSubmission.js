import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { createFirstMessage } from "../services/conversationService";

function createInitialState() {
  return {
    status: "idle",
    error: null,
    result: null,
    hasPendingSubmission: false,
  };
}

export default function useFirstMessageSubmission() {
  const [submission, setSubmission] = useState(createInitialState);

  const mountedRef = useRef(false);
  const pendingRef = useRef(null);
  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useLayoutEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      attemptIdRef.current += 1;
      inFlightRef.current = false;
    };
  }, []);

  const runSubmission = useCallback(async (pendingSubmission) => {
    if (!mountedRef.current || inFlightRef.current) {
      return null;
    }

    inFlightRef.current = true;

    const attemptId = ++attemptIdRef.current;
    const isCurrentAttempt = () =>
      mountedRef.current &&
      attemptIdRef.current === attemptId;

    setSubmission({
      status: "submitting",
      error: null,
      result: null,
      hasPendingSubmission: true,
    });

    try {
      const response = await createFirstMessage(
        pendingSubmission.content,
        pendingSubmission.idempotencyKey,
      );

      if (!isCurrentAttempt()) {
        return null;
      }

      if (response.status === 202) {
        setSubmission({
          status: "processing",
          error: null,
          result: response.data,
          hasPendingSubmission: true,
        });

        return response;
      }

      if (response.status === 200 || response.status === 201) {
        pendingRef.current = null;

        setSubmission({
          status: "success",
          error: null,
          result: response.data,
          hasPendingSubmission: false,
        });

        return response;
      }

      throw new Error(
        `Unexpected first-message submission status: ${response.status}`,
      );
    } catch (error) {
      if (isCurrentAttempt()) {
        setSubmission({
          status: "error",
          error,
          result: null,
          hasPendingSubmission: true,
        });
      }

      return null;
    } finally {
      if (isCurrentAttempt()) {
        inFlightRef.current = false;
      }
    }
  }, []);

  const submitMessage = useCallback((content) => {
    if (!mountedRef.current || inFlightRef.current) {
      return Promise.resolve(null);
    }

    if (
      ["submitting", "processing", "error"].includes(
        submission.status,
      )
    ) {
      return Promise.resolve(null);
    }

    const normalizedContent =
      typeof content === "string" ? content.trim() : "";

    if (!normalizedContent) {
      return Promise.resolve(null);
    }

    const pendingSubmission = {
      content: normalizedContent,
      idempotencyKey: globalThis.crypto.randomUUID(),
    };

    pendingRef.current = pendingSubmission;

    return runSubmission(pendingSubmission);
  }, [runSubmission, submission.status]);

  const retrySubmission = useCallback(() => {
    if (!mountedRef.current || inFlightRef.current) {
      return Promise.resolve(null);
    }

    const pendingSubmission = pendingRef.current;

    if (
      !pendingSubmission ||
      !["error", "processing"].includes(submission.status)
    ) {
      return Promise.resolve(null);
    }

    return runSubmission(pendingSubmission);
  }, [runSubmission, submission.status]);

  const reset = useCallback(() => {
    if (!mountedRef.current) {
      return;
    }

    attemptIdRef.current += 1;
    inFlightRef.current = false;
    pendingRef.current = null;

    setSubmission(createInitialState());
  }, []);

  return {
    ...submission,
    submitMessage,
    retrySubmission,
    reset,
  };
}
