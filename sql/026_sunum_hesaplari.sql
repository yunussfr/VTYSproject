-- Canlı ortamın iki personel hesabı (panel ve vitrin girişi). Şifreler README.md'dedir;
-- veritabanında yalnız scrypt özetleri tutulur.
INSERT INTO vtysp.hesaplar (kullanici_adi, sifre_ozeti, rol) VALUES
  ('sunum1@kuponatolyesi.test', 'scrypt$16384$8$1$0WOUwmyEFolTZ6e3+bul6g==$Uie73KuocIxTnxBuwgERYFHJAbYjJCJsjL+vRp8nP3U=', 'personel'),
  ('sunum2@kuponatolyesi.test', 'scrypt$16384$8$1$LVJCTy0t0Dt8khg7SQl0dg==$Sv/V5NaHkPBicpE5KFIsrB3WXwWNXwKJEr71dNUCIaE=', 'personel')
ON CONFLICT (kullanici_adi) DO UPDATE SET sifre_ozeti = EXCLUDED.sifre_ozeti, rol = EXCLUDED.rol;
