-- Canlı sunum için iki personel hesabı (panel ve vitrin girişi).
-- Şifreler depoda yoktur; yalnız scrypt özetleri burada. Şifreler ekipte saklanır.
-- Hesap zaten varsa dokunulmaz.
INSERT INTO vtysp.hesaplar (kullanici_adi, sifre_ozeti, rol) VALUES
  ('sunum1@kuponatolyesi.test', 'scrypt$16384$8$1$Om59GnSFNjZYWq/AcrAwTw==$znA+XEYhhf4HiMYtx+5iAcu1jmz9GjbpRQj0S6avaeU=', 'personel'),
  ('sunum2@kuponatolyesi.test', 'scrypt$16384$8$1$QRb2FtwzL/qZgKjm++ORkw==$zYSemwyniWzH+z5GrdQMPi0saDOZ4xqo6F8/FjAk3pQ=', 'personel')
ON CONFLICT (kullanici_adi) DO NOTHING;
