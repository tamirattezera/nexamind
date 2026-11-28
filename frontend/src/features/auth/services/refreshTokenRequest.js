import axios from "axios";
import { API_BASE_URL } from "../../../config/env";

export async function refreshTokenRequest(refreshToken) {
  const response = await axios.post(
    `${API_BASE_URL}/auth/token/refresh/`,
    { refresh: refreshToken },
    {
      headers: {
        "Content-Type": "application/json",
      },
    },
  );

  return response.data;
}
