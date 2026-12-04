import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { getConversationMessages } from "../services/conversationService";

function createInitialState(conversationId, isLoading = false) {
  return {
    conversationId,
    messages: [],
    nextCursor: null,
    hasMore: false,
    isLoading,
    isLoadingOlder: false,
    error: null,
    olderError: null,
  };
}

function mergeOlderMessages(olderMessages, currentMessages) {
  const messagesById = new Map();

  [...olderMessages, ...currentMessages].forEach((message) => {
    messagesById.set(message.id, message);
  });

  return Array.from(messagesById.values());
}

function appendNewMessages(currentMessages, newMessages) {
  const existingIds = new Set(
    currentMessages.map((message) => message.id),
  );
  const messagesToAppend = [];

  newMessages.forEach((message) => {
    if (!existingIds.has(message.id)) {
      existingIds.add(message.id);
      messagesToAppend.push(message);
    }
  });

  return [...currentMessages, ...messagesToAppend];
}

export default function useMessageHistory(conversationId) {
  const [history, setHistory] = useState(() =>
    createInitialState(conversationId),
  );

  const requestRef = useRef({
    conversationId: null,
    requestId: 0,
    initialController: null,
    olderController: null,
    isLoadingOlder: false,
  });
  const activeConversationRef = useRef(conversationId);

  useLayoutEffect(() => {
    activeConversationRef.current = conversationId;
  }, [conversationId]);

  const startInitialRequest = useCallback(async (activeConversationId) => {
    if (!activeConversationId) {
      return;
    }

    const previousRequest = requestRef.current;

    previousRequest.initialController?.abort();
    previousRequest.olderController?.abort();

    const controller = new AbortController();
    const requestId = previousRequest.requestId + 1;

    requestRef.current = {
      conversationId: activeConversationId,
      requestId,
      initialController: controller,
      olderController: null,
      isLoadingOlder: false,
    };

    setHistory(createInitialState(activeConversationId, true));

    try {
      const response = await getConversationMessages(activeConversationId, {
        signal: controller.signal,
      });

      const activeRequest = requestRef.current;

      if (
        controller.signal.aborted ||
        activeRequest.requestId !== requestId ||
        activeRequest.conversationId !== activeConversationId
      ) {
        return;
      }

      setHistory({
        conversationId: activeConversationId,
        messages: response.results,
        nextCursor: response.next,
        hasMore: response.has_more,
        isLoading: false,
        isLoadingOlder: false,
        error: null,
        olderError: null,
      });
    } catch (error) {
      const activeRequest = requestRef.current;

      if (
        controller.signal.aborted ||
        activeRequest.requestId !== requestId ||
        activeRequest.conversationId !== activeConversationId
      ) {
        return;
      }

      setHistory({
        ...createInitialState(activeConversationId),
        error,
      });
    }
  }, []);

  useEffect(() => {
    if (!conversationId) {
      setHistory(createInitialState(null));
      return undefined;
    }

    startInitialRequest(conversationId);

    return () => {
      const activeRequest = requestRef.current;

      if (activeRequest.conversationId === conversationId) {
        activeRequest.initialController?.abort();
        activeRequest.olderController?.abort();
        activeRequest.requestId += 1;
        activeRequest.isLoadingOlder = false;
      }
    };
  }, [conversationId, startInitialRequest]);

  const retry = useCallback(() => {
    return startInitialRequest(conversationId);
  }, [conversationId, startInitialRequest]);

  const loadOlderMessages = useCallback(async () => {
    if (
      !conversationId ||
      history.conversationId !== conversationId ||
      !history.hasMore ||
      !history.nextCursor
    ) {
      return;
    }

    const activeRequest = requestRef.current;

    if (
      activeRequest.conversationId !== conversationId ||
      activeRequest.isLoadingOlder
    ) {
      return;
    }

    const controller = new AbortController();
    const requestId = activeRequest.requestId;
    const cursor = history.nextCursor;

    activeRequest.olderController = controller;
    activeRequest.isLoadingOlder = true;

    setHistory((currentHistory) => {
      if (currentHistory.conversationId !== conversationId) {
        return currentHistory;
      }

      return {
        ...currentHistory,
        isLoadingOlder: true,
        olderError: null,
      };
    });

    try {
      const response = await getConversationMessages(conversationId, {
        cursor,
        signal: controller.signal,
      });

      const currentRequest = requestRef.current;

      if (
        controller.signal.aborted ||
        currentRequest.requestId !== requestId ||
        currentRequest.conversationId !== conversationId
      ) {
        return;
      }

      setHistory((currentHistory) => {
        if (currentHistory.conversationId !== conversationId) {
          return currentHistory;
        }

        return {
          ...currentHistory,
          messages: mergeOlderMessages(
            response.results,
            currentHistory.messages,
          ),
          nextCursor: response.next,
          hasMore: response.has_more,
          isLoadingOlder: false,
          olderError: null,
        };
      });
    } catch (error) {
      const currentRequest = requestRef.current;

      if (
        controller.signal.aborted ||
        currentRequest.requestId !== requestId ||
        currentRequest.conversationId !== conversationId
      ) {
        return;
      }

      setHistory((currentHistory) => {
        if (currentHistory.conversationId !== conversationId) {
          return currentHistory;
        }

        return {
          ...currentHistory,
          isLoadingOlder: false,
          olderError: error,
        };
      });
    } finally {
      const currentRequest = requestRef.current;

      if (
        currentRequest.requestId === requestId &&
        currentRequest.olderController === controller
      ) {
        currentRequest.isLoadingOlder = false;
        currentRequest.olderController = null;
      }
    }
  }, [conversationId, history]);

  const appendMessages = useCallback(
    (newMessages) => {
      if (
        !conversationId ||
        !Array.isArray(newMessages) ||
        newMessages.length === 0 ||
        activeConversationRef.current !== conversationId ||
        requestRef.current.conversationId !== conversationId
      ) {
        return;
      }

      setHistory((currentHistory) => {
        if (
          currentHistory.conversationId !== conversationId ||
          activeConversationRef.current !== conversationId ||
          requestRef.current.conversationId !== conversationId
        ) {
          return currentHistory;
        }

        return {
          ...currentHistory,
          messages: appendNewMessages(
            currentHistory.messages,
            newMessages,
          ),
        };
      });
    },
    [conversationId],
  );

  const visibleHistory =
    history.conversationId === conversationId
      ? history
      : createInitialState(conversationId, Boolean(conversationId));

  return {
    ...visibleHistory,
    appendMessages,
    loadOlderMessages,
    retry,
  };
}
