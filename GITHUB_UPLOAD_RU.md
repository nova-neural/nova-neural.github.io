# Как выложить MAVYREN AI 1.7 на GitHub (Windows)

## 1. Подготовь архив

1. Скачай `MAVYREN_AI_GitHub_Ready_1.7.zip`.
2. Распакуй его, например, в `C:\Users\YOUR_NAME\Desktop\MAVYREN-AI-GitHub`.
3. Открой распакованную папку. В корне должны находиться `package.json`, `main.js`, `preload.js`, `index.html`, `renderer.js`, `styles.css`, `README.md`, `README_RU.md` и `MAVYREN_START.bat`.
4. Не загружай `node_modules`, папку `release` или персональные файлы. Они исключены через `.gitignore`.

## 2. Создай репозиторий

1. Открой <https://github.com/new> и войди в аккаунт GitHub.
2. В поле **Repository name** напиши `mavyren-ai-desktop` (или выбери другое имя).
3. Выбери **Private**, если пока не хочешь показывать исходники всем. Для публичного проекта выбери **Public**.
4. Не ставь галочки добавления README, `.gitignore` или License — они уже входят в подготовленный проект.
5. Нажми **Create repository**.

## 3. Самый простой способ — через сайт GitHub

1. На странице нового пустого репозитория нажми **Add file → Upload files**.
2. Перетащи в область загрузки ВСЕ файлы и папки из распакованной папки проекта. Загружай содержимое папки, а не сам ZIP.
3. Убедись, что добавлены скрытые элементы `.gitignore`, `.gitattributes` и папка `.github`. В Проводнике Windows включи **Вид → Показать → Скрытые элементы**, если они не видны.
4. В поле сообщения коммита напиши `Add MAVYREN AI 1.7 source`.
5. Нажми **Commit changes**.

После загрузки на главной странице репозитория должны отображаться файлы `package.json`, `main.js`, `index.html` и `README.md` прямо на верхнем уровне. Если видишь только ZIP-файл или вложенную папку, значит архив не был распакован перед загрузкой.

## 4. Альтернативный способ — GitHub Desktop

1. Установи GitHub Desktop: <https://desktop.github.com/>.
2. В GitHub Desktop выбери **File → Add local repository** или создай новый репозиторий.
3. Укажи распакованную папку MAVYREN AI. Если Git-репозитория там ещё нет, выбери создание репозитория в этой папке.
4. В списке изменений проверь, что нет `node_modules`, API-ключей или личных файлов.
5. Введи сообщение `Add MAVYREN AI 1.7 source`, нажми **Commit to main**, затем **Publish repository**.
6. Выбери Private или Public и опубликуй репозиторий.

## 5. Способ через Git в командной строке

Сначала создай пустой репозиторий на GitHub. Затем открой CMD или Git Bash в папке проекта и выполни команды, заменив `YOUR_USERNAME` на свой логин GitHub:

```cmd
git init
git add .
git status
git commit -m "Add MAVYREN AI 1.7 source"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/mavyren-ai-desktop.git
git push -u origin main
```

Перед `git commit` внимательно посмотри на результат `git status`: в списке не должно быть API-ключей, паролей, `.env`, `node_modules` или папки `release`.

## 6. Как проверить проект после скачивания из GitHub

На компьютере, где будет запускаться приложение, нужны Node.js и npm. Открой CMD в папке проекта и выполни:

```cmd
npm install
npm run check
npm start
```

Или запусти `MAVYREN_START.bat`. После открытия приложения введи свой API-ключ провайдера моделей в настройках подключения. Не добавляй ключ в GitHub, README, `main.js`, `renderer.js`, скриншоты или Issues.

## Важно о секретах и публичном репозитории

- Если ключ провайдера моделей случайно попал в публичный репозиторий, немедленно отзови его в кабинете провайдера и создай новый. Простое удаление строки из последнего коммита не гарантирует удаление секрета из истории Git.
- API-ключ для приложения вводится локально в его настройках. В репозитории не должно быть твоего реального ключа.
- Публичный репозиторий виден всем. Выбирай Private, если не хочешь открывать исходный код.
- В проект не добавлена лицензия. Чтобы явно разрешить другим использовать и изменять код, сначала выбери подходящую лицензию и добавь файл `LICENSE`.

Официальная инструкция GitHub по загрузке файлов: <https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository>.
