from rest_framework.pagination import PageNumberPagination


class ConversationPagination(PageNumberPagination):
    """Paginate a user's conversations."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100
