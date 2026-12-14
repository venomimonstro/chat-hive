import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import install


class InstallTest(unittest.TestCase):
    def test_setup_and_restart(self):
        old = Path.cwd()
        mask = os.umask(0o077)
        self.addCleanup(os.umask, mask)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, old)
        os.chdir(temp.name)
        template = Path(".env.production.example")
        template.write_bytes((Path(__file__).resolve().parents[1] / template).read_bytes())
        answers = ["chat.site.ru", "owner@site.ru", "smtp.site.ru", "login", "mail@site.ru"]
        with patch("builtins.input", side_effect=answers), patch("getpass.getpass", return_value="sec$#123"), \
                patch("install.socket.socket"), patch("install.socket.getaddrinfo"), \
                patch("install.smtplib.SMTP"), patch("install.sys.argv", ["install.py"]), \
                patch("install.run", return_value=0) as run:
            install.install()
            self.assertIn("-first-owner", run.call_args.args)
            original = install.env.read_text()
            self.assertIn("CHAT_SMTP_PASSWORD='sec$#123'", original)
            self.assertNotIn("CHANGE_ME", original)
            self.assertEqual(install.env.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(SystemExit):
                install.install()
            self.assertEqual(install.env.read_text(), original)
        with patch("builtins.input", return_value=answers[1]), patch("install.run", return_value=0), \
                patch("install.sys.argv", ["install.py", "--resume"]):
            install.install()
            self.assertEqual(install.env.read_text(), original)
