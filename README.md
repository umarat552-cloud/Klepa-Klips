# Klepa Klips

Адаптивная видеоплатформа для компьютеров и мобильных браузеров (Node.js + Express + SQLite).

## Локальный запуск

1. Установи Node.js LTS (>= 18).
2. В папке проекта выполни:

```bash
npm install
npm start
```

3. Открой `http://localhost:3000`

## Деплой на GitHub + Render

1. Загрузи все файлы из этой папки в новый репозиторий на GitHub.
2. На Render.com нажми **New +** -> **Web Service** (или **Blueprint**, если хочешь, чтобы настройки подтянулись автоматически из `render.yaml`).
3. Подключи свой GitHub-репозиторий.
4. Проверь настройки:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/healthz`
5. В разделе **Environment Variables** добавь:
   - `NODE_ENV` = `production`
   - `SESSION_SECRET` = длинная случайная строка (или нажми Generate)
6. Нажми **Create Web Service**.

## Важно про бесплатный тариф Render

На бесплатном тарифе Render файловая система временная: после перезапуска или нового деплоя папки `data/` (база SQLite) и `uploads/` (загруженные видео) сбрасываются. Чтобы данные сохранялись постоянно, понадобится подключить Render Persistent Disk и указать переменные окружения `DATA_DIR` и `UPLOADS_DIR`, либо вынести базу и видео во внешнее хранилище.
