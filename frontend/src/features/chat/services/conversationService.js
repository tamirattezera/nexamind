import apiClient from "../../../services/api/apiClient";

export async function getConversations({ page = 1, pageSize = 20 } = {}) {
  const response = await apiClient.get("/conversations/", {
    params: {
      page,
      page_size: pageSize,
    },
  });

  return response.data;
}
