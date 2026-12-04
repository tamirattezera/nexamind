import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { sendConversationMessage } from "../services/conversationService";

function createInitialState(conversationId) {
  return {
    conversationId,
    status: "idle",
    error: null,
    result: null,
    hasPendingSubmission: false,
  };
}

export default function useMessageSubmission(conversationId) {
  const [submission, setSubmission] = useState(() =>
    createInitialState(conversationId),
  );

  // Refs coordinate requests; renderable values remain in React state.
  const activeConversationRef = useRef(conversationId);
  const pendingRef = useRef(null);
  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  // Invalidate requests from the previous route without setting state in an effect.
  useLayoutEffect(() => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    pendingRef.current = null;
    activeConversationRef.current = conversationId;

    return () => {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
    };
  }, [conversationId]);

  const runSubmission = useCallback(
    async (pendingSubmission) => {
      if (
        !conversationId ||
        activeConversationRef.current !== conversationId ||
        inFlightRef.current
      ) {
        return null;
      }

      inFlightRef.current = true;

      const attemptId = attemptIdRef.current + 1;
      attemptIdRef.current = attemptId;

      const isCurrentAttempt = () =>
        attemptIdRef.current === attemptId &&
        activeConversationRef.current === conversationId;

      setSubmission({
        conversationId,
        status: "submitting",
        error: null,
        result: null,
        hasPendingSubmission: true,
      });

      try {
        const response = await sendConversationMessage(
          conversationId,
          pendingSubmission.content,
          pendingSubmission.idempotencyKey,
        );

        if (!isCurrentAttempt()) {
          return null;
        }

        if (response.status === 202) {
          setSubmission({
            conversationId,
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
            conversationId,
            status: "success",
            error: null,
            result: response.data,
            hasPendingSubmission: false,
          });

          return response;
        }

        throw new Error(
          `Unexpected message submission status: ${response.status}`,
        );
      } catch (error) {
        if (isCurrentAttempt()) {
          setSubmission({
            conversationId,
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
    },
    [conversationId],
  );

  const submitMessage = useCallback(
    (content) => {
      if (
        !conversationId ||
        activeConversationRef.current !== conversationId ||
        inFlightRef.current
      ) {
        return Promise.resolve(null);
      }

      if (
        submission.conversationId === conversationId &&
        ["submitting", "processing"].includes(submission.status)
      ) {
        return Promise.resolve(null);
      }

      const normalizedContent =
        typeof content === "string" ? content.trim() : "";

      if (!normalizedContent) {
        return Promise.resolve(null);
      }

      const pendingSubmission = {
        conversationId,
        content: normalizedContent,
        idempotencyKey: globalThis.crypto.randomUUID(),
      };

      pendingRef.current = pendingSubmission;

      return runSubmission(pendingSubmission);
    },
    [conversationId, runSubmission, submission],
  );

  const retrySubmission = useCallback(() => {
    if (
      !conversationId ||
      activeConversationRef.current !== conversationId ||
      inFlightRef.current
    ) {
      return Promise.resolve(null);
    }

    const pendingSubmission = pendingRef.current;

    if (
      !pendingSubmission ||
      pendingSubmission.conversationId !== conversationId ||
      submission.conversationId !== conversationId ||
      !["error", "processing"].includes(submission.status)
    ) {
      return Promise.resolve(null);
    }

    return runSubmission(pendingSubmission);
  }, [conversationId, runSubmission, submission]);

  const reset = useCallback(() => {
    if (activeConversationRef.current !== conversationId) {
      return;
    }

    attemptIdRef.current += 1;
    inFlightRef.current = false;
    pendingRef.current = null;

    setSubmission(createInitialState(conversationId));
  }, [conversationId]);

  const visibleSubmission =
    submission.conversationId === conversationId
      ? submission
      : createInitialState(conversationId);

  return {
    ...visibleSubmission,
    submitMessage,
    retrySubmission,
    reset,
  };
}
