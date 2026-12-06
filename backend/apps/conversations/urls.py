from django.urls import path

from .views import (
    ArchivedConversationListView,
    ConversationDetailView,
    ConversationListCreateView,
    FirstMessageView,
    MessageListView,
)

urlpatterns = [
    path(
        "first-message/",
        FirstMessageView.as_view(),
        name="first-message",
    ),
    path(
        "",
        ConversationListCreateView.as_view(),
        name="conversation-list-create",
    ),
    path(
        "archived/",
        ArchivedConversationListView.as_view(),
        name="conversation-archived-list",
    ),
    path(
        "<uuid:id>/messages/",
        MessageListView.as_view(),
        name="message-list",
    ),
    path(
        "<uuid:id>/",
        ConversationDetailView.as_view(),
        name="conversation-detail",
    ),
]
