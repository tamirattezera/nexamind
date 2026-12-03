import uuid

from django.contrib.auth import get_user_model
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.db.migrations.loader import MigrationLoader
from django.test import TransactionTestCase


class ConversationTitleSourceMigrationTests(TransactionTestCase):
    migrate_from = ("conversations", "0005_chatturn_execution_claim_id_and_more")
    migrate_to = (
        "conversations",
        "0006_firstmessageoperation_conversation_title_source_and_more",
    )

    def setUp(self):
        MigrationExecutor(connection).migrate([self.migrate_from])
        self.user = get_user_model().objects.create_user(
            email="migration@example.com",
            password="StrongTestPassword123!",
        )

        old_apps = MigrationExecutor(connection).loader.project_state(
            [self.migrate_from],
        ).apps
        old_conversation = old_apps.get_model("conversations", "Conversation")
        self.conversation_id = uuid.uuid4()
        self.original_title = "Existing title must be preserved"
        old_conversation.objects.create(
            id=self.conversation_id,
            user_id=self.user.pk,
            title=self.original_title,
        )

        MigrationExecutor(connection).migrate([self.migrate_to])

    def tearDown(self):
        latest_apps = MigrationLoader(connection).graph.leaf_nodes()
        MigrationExecutor(connection).migrate(latest_apps)
        super().tearDown()

    def test_existing_title_is_preserved_and_marked_manual(self):
        current_apps = MigrationExecutor(connection).loader.project_state(
            [self.migrate_to],
        ).apps
        conversation = current_apps.get_model(
            "conversations",
            "Conversation",
        ).objects.get(pk=self.conversation_id)

        self.assertEqual(conversation.title, self.original_title)
        self.assertEqual(conversation.title_source, "manual")
