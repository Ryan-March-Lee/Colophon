"""标签分组：一个标签只属于一个组、未分组是算出来的、合并与删组的行为。

分组是检索台的地基，这几条不变量坏了，首页就会静默丢文献。
"""

import importlib
import os
import unittest
from tempfile import TemporaryDirectory


class TagGroupTests(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        os.environ["COLOPHON_LIBRARY"] = self._tmp.name
        # 依次重载，让 db / repo 拿到新的 LIBRARY 常量
        import app.paths
        import app.db
        import app.repo

        importlib.reload(app.paths)
        importlib.reload(app.db)
        importlib.reload(app.repo)
        self.repo = app.repo
        self.db = app.db
        self.db.init_db()
        self.conn = self.db.connect()
        self.item_id = self.repo.import_pdf(
            self.conn, "paper.pdf", b"%PDF-1.4 test"
        )["item_id"]

    def tearDown(self):
        self.conn.close()
        os.environ.pop("COLOPHON_LIBRARY", None)
        self._tmp.cleanup()

    def _snapshot(self):
        data = self.repo.list_tag_groups(self.conn)
        groups = {g["name"]: [t["name"] for t in g["tags"]] for g in data["groups"]}
        return groups, [t["name"] for t in data["unfiled"]]

    def test_new_tag_without_group_lands_in_unfiled(self):
        self.repo.add_tag(self.conn, self.item_id, "topic", "杂项")
        self.conn.commit()
        groups, unfiled = self._snapshot()
        self.assertEqual(groups, {})
        self.assertEqual(unfiled, ["杂项"])

    def test_tag_created_into_group(self):
        group_id = self.repo.ensure_tag_group(self.conn, "功放组")
        self.conn.commit()
        self.repo.add_tag(self.conn, self.item_id, "topic", "Doherty", group_id=group_id)
        self.conn.commit()
        groups, unfiled = self._snapshot()
        self.assertEqual(groups, {"功放组": ["Doherty"]})
        self.assertEqual(unfiled, [])

    def test_group_name_creates_group_on_the_fly(self):
        self.repo.add_tag(
            self.conn, self.item_id, "topic", "神经网络", group_name="算法组"
        )
        self.conn.commit()
        groups, _ = self._snapshot()
        self.assertEqual(groups, {"算法组": ["神经网络"]})

    def test_unfiled_tag_moves_into_group(self):
        self.repo.add_tag(self.conn, self.item_id, "topic", "包络跟踪")
        group_id = self.repo.ensure_tag_group(self.conn, "功放组")
        self.conn.commit()
        tag_id = self.repo._find_tag(self.conn, "包络跟踪")
        self.repo.set_tag_group(self.conn, tag_id, group_id)
        groups, unfiled = self._snapshot()
        self.assertEqual(groups, {"功放组": ["包络跟踪"]})
        self.assertEqual(unfiled, [])

    def test_tag_is_never_silently_moved_between_groups(self):
        pa = self.repo.ensure_tag_group(self.conn, "功放组")
        algo = self.repo.ensure_tag_group(self.conn, "算法组")
        self.conn.commit()
        self.repo.add_tag(self.conn, self.item_id, "topic", "DPD", group_id=pa)
        self.conn.commit()
        # 另一个组也「声明」这个标签，不能把已有归属悄悄改掉
        self.repo.ensure_tag(self.conn, "DPD", group_id=algo)
        self.conn.commit()
        groups, _ = self._snapshot()
        self.assertEqual(groups["功放组"], ["DPD"])
        self.assertEqual(groups["算法组"], [])

    def test_empty_group_is_kept(self):
        self.repo.ensure_tag_group(self.conn, "空组")
        self.conn.commit()
        groups, _ = self._snapshot()
        self.assertEqual(groups, {"空组": []})

    def test_reader_reuses_same_group_tag_and_rejects_cross_group_names(self):
        source = self.repo.ensure_tag_group(self.conn, "方法")
        target = self.repo.ensure_tag_group(self.conn, "主题")
        tag = self.repo.ensure_tag(self.conn, "DPD", group_id=source)
        self.repo.ensure_tag(self.conn, "旧标签")
        self.conn.commit()

        for name, group_id, expected_group in (("dpd", target, source), ("旧标签", source, None)):
            with self.subTest(name=name):
                with self.assertRaises(self.repo.TagGroupMismatch) as conflict:
                    self.repo.add_tag(self.conn, self.item_id, "topic", name,
                                      group_id=group_id, require_group_match=True)
                self.assertEqual(conflict.exception.group_id, expected_group)
                self.assertEqual(self.repo.get_item(self.conn, self.item_id)["topicIds"], [])

        item = self.repo.add_tag(self.conn, self.item_id, "topic", "dpd",
                                 group_id=source, require_group_match=True)
        self.assertEqual(item["topicIds"], [tag])
        self.assertEqual(item["tags"]["topic"], ["DPD"])
        self.assertEqual(self._snapshot(), ({"方法": ["DPD"], "主题": []}, ["旧标签"]))

    def test_merge_inherits_group_from_merged_tag(self):
        group_id = self.repo.ensure_tag_group(self.conn, "功放组")
        self.conn.commit()
        self.repo.add_tag(self.conn, self.item_id, "topic", "Doherty", group_id=group_id)
        self.conn.commit()
        self.repo.merge(self.conn, "topic", "Doherty", "Doherty PA")
        self.conn.commit()
        groups, unfiled = self._snapshot()
        self.assertEqual(groups, {"功放组": ["Doherty PA"]})
        self.assertEqual(unfiled, [])

    def test_rename_preserves_tag_identity_and_releases_old_name(self):
        group = self.repo.ensure_tag_group(self.conn, "功放组")
        self.repo.add_tag(self.conn, self.item_id, "topic", "dpd", group_id=group)
        tag_id = self.repo._find_tag(self.conn, "dpd")
        self.repo.set_tag_definition(self.conn, tag_id, "数字预失真")
        original = self.repo.list_tags(self.conn)[0]

        for name, expected_name in ((" DPD ", "DPD"), ("新名字", "新名字")):
            with self.subTest(name=name):
                plan, applied = self.repo.rename_tag(self.conn, tag_id, name)
                self.assertFalse(applied)
                self.assertEqual((plan["action"], plan["name"]), ("rename", expected_name))
                self.assertEqual(plan["source"]["group_id"], group)
                self.assertEqual(self.repo.rename_tag(self.conn, tag_id, name, plan["token"]), (plan, True))
        self.assertEqual(self.repo.list_tags(self.conn), [{**original, "name": "新名字"}])
        self.assertEqual(self.repo.get_item(self.conn, self.item_id)["topicIds"], [tag_id])
        self.assertEqual(self._snapshot(), ({"功放组": ["新名字"]}, []))
        self.assertIsNone(self.repo._find_tag(self.conn, "dpd"))

    def test_rename_collision_keeps_existing_group_and_deduplicates_without_alias(self):
        for group_name in (None, "目标组"):
            with self.subTest(group=group_name):
                suffix = group_name or "未分组"
                source_name, target_name = "旧名" + suffix, "新名" + suffix
                second = self.repo.import_pdf(self.conn, suffix + ".pdf", b"%PDF " + suffix.encode())["item_id"]
                source_group = self.repo.ensure_tag_group(self.conn, "来源组")
                target_group = self.repo.ensure_tag_group(self.conn, group_name) if group_name else None
                self.repo.add_tag(self.conn, self.item_id, "topic", source_name, group_id=source_group)
                self.repo.add_tag(self.conn, second, "topic", source_name)
                self.repo.add_tag(self.conn, self.item_id, "topic", target_name, group_id=target_group)
                source = self.repo._find_tag(self.conn, source_name)
                target = self.repo._find_tag(self.conn, target_name)
                self.repo.set_tag_definition(self.conn, source, "来源定义")
                if group_name:
                    self.repo.set_tag_definition(self.conn, target, "目标定义")

                plan, applied = self.repo.rename_tag(self.conn, source, target_name)
                self.assertFalse(applied)
                self.assertEqual((plan["action"], plan["item_count"]), ("merge", 2))
                self.assertEqual(plan["target"]["group_id"], target_group)
                self.assertEqual(self.repo.rename_tag(self.conn, source, target_name, plan["token"]), (plan, True))
                for item in (self.item_id, second):
                    topics = self.repo.get_item(self.conn, item)["topicIds"]
                    self.assertEqual(topics.count(target), 1)
                    self.assertNotIn(source, topics)
                expected_group = self._snapshot()[0][group_name] if group_name else self._snapshot()[1]
                self.assertIn(target_name, expected_group)
                tag = next(t for t in self.repo.list_tags(self.conn) if t["id"] == target)
                self.assertEqual(tag["definition"], "目标定义" if group_name else "来源定义")
                self.assertIsNone(self.repo._find_tag(self.conn, source_name))
                self.assertNotEqual(self.repo.ensure_tag(self.conn, source_name), target)
                self.conn.commit()

    def test_new_collision_requires_confirmation_and_valid_legacy_alias_resolves(self):
        self.repo.add_tag(self.conn, self.item_id, "topic", "来源")
        source = self.repo._find_tag(self.conn, "来源")
        before, _ = self.repo.rename_tag(self.conn, source, "目标")
        self.repo.add_tag(self.conn, self.item_id, "topic", "目标")
        after, applied = self.repo.rename_tag(self.conn, source, "目标", before["token"])
        self.assertFalse(applied)
        self.assertEqual(after["action"], "merge")
        self.assertEqual(self.repo._find_tag(self.conn, "来源"), source)

        self.repo.merge(self.conn, "topic", "目标", "正式名称")
        after, applied = self.repo.rename_tag(self.conn, source, "目标", after["token"])
        self.assertFalse(applied)
        self.assertEqual(after["name"], "正式名称")
        self.assertEqual(self.repo.rename_tag(self.conn, source, "目标", after["token"]), (after, True))
        self.assertIsNone(self.repo._find_tag(self.conn, "来源"))
        self.assertEqual(self.repo._find_tag(self.conn, "目标"), after["target"]["id"])

    def test_rename_can_reuse_name_with_only_a_legacy_deleted_record(self):
        self.repo.add_tag(self.conn, self.item_id, "topic", "旧目标")
        self.repo.merge(self.conn, "topic", "旧目标", "已合并")
        self.repo.delete_tag(self.conn, self.repo._find_tag(self.conn, "已合并"), 1)
        self.repo.add_tag(self.conn, self.item_id, "topic", "来源")
        source = self.repo._find_tag(self.conn, "来源")

        plan, _ = self.repo.rename_tag(self.conn, source, "旧目标")
        self.assertEqual(plan["action"], "rename")
        self.assertEqual(self.repo.rename_tag(self.conn, source, "旧目标", plan["token"]), (plan, True))
        self.assertEqual(self.repo._find_tag(self.conn, "旧目标"), source)

    def test_delete_group_returns_tags_to_unfiled(self):
        group_id = self.repo.ensure_tag_group(self.conn, "功放组")
        self.conn.commit()
        self.repo.add_tag(self.conn, self.item_id, "topic", "Doherty", group_id=group_id)
        self.conn.commit()
        self.assertEqual(self.repo.delete_tag_group(self.conn, group_id), 1)
        groups, unfiled = self._snapshot()
        self.assertEqual(groups, {})
        self.assertEqual(unfiled, ["Doherty"])
        # 再删一次：已不存在
        self.assertIsNone(self.repo.delete_tag_group(self.conn, group_id))

    def test_delete_tag_clears_links_and_aliases_across_documents(self):
        second_item = self.repo.import_pdf(
            self.conn, "second.pdf", b"%PDF-1.4 second"
        )["item_id"]
        group_id = self.repo.ensure_tag_group(self.conn, "功放组")
        self.repo.add_tag(self.conn, self.item_id, "topic", "旧写法", group_id=group_id)
        self.repo.merge(self.conn, "topic", "旧写法", "DPD")
        self.repo.add_tag(self.conn, second_item, "topic", "旧写法")
        self.repo.add_tag(self.conn, second_item, "topic", "保留标签")
        tag_id = self.repo._find_tag(self.conn, "DPD")

        self.assertEqual(self.repo.delete_tag(self.conn, tag_id, 1), (2, False))
        self.assertEqual(self._snapshot(), ({"功放组": ["DPD"]}, ["保留标签"]))
        self.assertEqual(self.repo.delete_tag(self.conn, tag_id, 2), (2, True))
        self.assertIsNone(self.repo.delete_tag(self.conn, tag_id, 2))
        self.assertIsNone(self.repo._find_tag(self.conn, "旧写法"))
        self.assertEqual(self._snapshot(), ({"功放组": []}, ["保留标签"]))
        first = self.repo.get_item(self.conn, self.item_id)
        second = self.repo.get_item(self.conn, second_item)
        self.assertEqual(first["topicIds"], [])
        self.assertEqual(second["tags"]["topic"], ["保留标签"])
        self.assertTrue(first["hasFile"])
        self.assertTrue(second["hasFile"])

    def test_delete_unused_tag_can_be_recreated_with_a_new_id(self):
        self.repo.add_tag(self.conn, self.item_id, "topic", "临时标签")
        tag_id = self.repo._find_tag(self.conn, "临时标签")
        self.repo.remove_tag(self.conn, self.item_id, "topic", "临时标签")

        self.assertEqual(self.repo.delete_tag(self.conn, tag_id, 0), (0, True))
        self.assertEqual(self._snapshot(), ({}, []))
        self.repo.add_tag(self.conn, self.item_id, "topic", "临时标签")
        self.assertNotEqual(self.repo._find_tag(self.conn, "临时标签"), tag_id)

    def test_group_name_is_reused_case_insensitively(self):
        first = self.repo.ensure_tag_group(self.conn, "功放组")
        self.conn.commit()
        second = self.repo.ensure_tag_group(self.conn, "功放组")
        self.assertEqual(first, second)
        self.assertEqual(len(self.repo.list_tag_groups(self.conn)["groups"]), 1)


if __name__ == "__main__":
    unittest.main()
