import apiClient from "../../../services/api/apiClient";

export async function getConversations({
  page = 1,
  pageSize = 20,
  search = "",
} = {}) {
  const normalizedSearch = search.trim();

  const response = await apiClient.get("/conversations/", {
    params: {
      page,
      page_size: pageSize,
      ...(normalizedSearch ? { search: normalizedSearch } : {}),
    },
  });

  return response.data;
}

export async function getArchivedConversations({
  page = 1,
  pageSize = 20,
} = {}) {
  const response = await apiClient.get("/conversations/archived/", {
    params: {
      page,
      page_size: pageSize,
    },
  });

  return response.data;
}

export async function updateConversation(conversationId, updates) {
  const response = await apiClient.patch(
    `/conversations/${conversationId}/`,
    updates,
  );

  return response.data;
}

export async function deleteConversation(conversationId) {
  const response = await apiClient.delete(
    `/conversations/${conversationId}/`,
  );

  return response.status;
}

export async function getConversationMessages(
  conversationId,
  { cursor, pageSize = 30, signal } = {},
) {
  const response = await apiClient.get(
    `/conversations/${conversationId}/messages/`,
    {
      params: {
        ...(cursor ? { cursor } : {}),
        page_size: pageSize,
      },
      signal,
    },
  );

  return response.data;
}


export async function createFirstMessage(
  content,
  idempotencyKey,
) {
  const response = await apiClient.post(
    "/conversations/first-message/",
    { content },
    {
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
    },
  );

  return {
    data: response.data,
    status: response.status,
  };
}

export async function sendConversationMessage(
  conversationId,
  content,
  idempotencyKey,
) {
  const response = await apiClient.post(
    `/conversations/${conversationId}/messages/`,
    { content },
    {
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
    },
  );

  return {
    data: response.data,
    status: response.status,
  };
}
