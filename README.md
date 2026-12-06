# СкладПоток

Прототип управления запасами и отгрузками для малого бизнеса. Курсовая работа по дисциплине «Архитектура клиент-серверных приложений», РТУ МИРЭА. Автор — Зайцев Михаил Дмитриевич, ИКБО-13-24.

## Демо на GitHub Pages

[Открыть демо](https://mikezay1.github.io/KursachZMD/). В браузере доступны карточки товаров, приёмка, отгрузки и журнал движений. В каждом профиле браузера хранятся свои демонстрационные данные. Для проверки клиент-серверной архитектуры, GraphQL и MongoDB используйте запуск в Docker Desktop.

Демо собирается командой `node scripts/build-pages.mjs <новая-папка>`. Ветка `gh-pages` содержит только результат сборки и служит источником публикации в GitHub Pages.

## Запуск в Docker Desktop

Включите Linux containers в Docker Desktop и выполните из папки проекта:

```powershell
docker compose up -d --build --wait
docker compose ps
```

Откройте [СкладПоток](http://127.0.0.1:8080). На двух демо-складах появятся пять позиций, а в отгрузках — один черновик. Данные в двух именованных томах сохраняются при `docker compose down` и следующем запуске. Для другого порта задайте `$env:APP_PORT='8081'` перед запуском. HTTP доступен только на loopback. Набор рассчитан на локальную демонстрацию с вымышленными данными.

## Демонстрация

1. В «Остатках» найдите `MSK / TAPE-50`. Исходный остаток — 18 при минимуме 20. Проведите приёмку 10 единиц.
2. Создайте отгрузку 6 единиц того же товара с тестовым получателем. Черновик оставляет остаток 28.
3. Нажмите «Отправить». Остаток станет 22, статус — «В пути». В «Движениях» видны записи +10 и −6.
4. Подтвердите доставку. Если для другой отгрузки не хватило товара, проведите приёмку и нажмите «Повторить отправку».

## Архитектура и контракт

- `src/gateway.js` — API Gateway, статический клиент и GraphQL `POST /graphql`.
- `src/schema.graphql` — типы, входы, запросы и мутации. Ошибки прикладных операций находятся в `errors[].extensions.code`.
- `src/inventory.js` — справочник позиций, складские движения, проверка и атомарное изменение остатка.
- `src/logistics.js` — черновики, отправка и доставка. Повтор отправки использует ID отгрузки как ключ списания.
- `web/` — представление. `docs/Схемы.drawio` — редактируемые схемы, которые открываются в draw.io.
- `compose.yaml` — пять контейнеров, внутренняя сеть и отдельный том для каждой MongoDB.

Пример запроса GraphQL в PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:8080/graphql -Method Post `
  -ContentType 'application/json' `
  -Body (@{ query = '{ items { warehouse sku onHand low } }' } | ConvertTo-Json)
```

Одна отгрузка содержит один артикул одного склада. Журнал в документе позиции ограничен 5000 движениями. Запросы чтения возвращают до 1000 позиций, 200 отгрузок и 100 последних движений. После ошибки отправки статус «Ожидает списания» позволяет повторить операцию. Для промышленной среды потребуются аутентификация, HTTPS, правила сетевого доступа и резервное копирование.

## Проверка и CI

После сборки основного стенда запустите отдельный проект, чтобы изменения тестов не попали в демонстрационные данные:

```powershell
$env:APP_PORT='18080'
docker compose -p sklad-kurs-check up -d --no-build --wait
docker compose -p sklad-kurs-check exec -T -e BASE_URL=http://127.0.0.1:3000 gateway npm test
docker compose -p sklad-kurs-check down -v
Remove-Item Env:APP_PORT
```

Последняя команда Docker удаляет только тома указанного тестового проекта. `Jenkinsfile` описывает такой же цикл на выделенном Linux-агенте с меткой `docker-linux`, Git и Docker Compose. Для Pipeline from SCM укажите репозиторий проекта и путь `Jenkinsfile`. CI разворачивает временный стенд, запускает тесты и удаляет его после завершения. Исходники можно открыть в IntelliJ IDEA как существующий проект и указать Node.js 22 для запуска и отладки. Контейнерный запуск обходится без локальной установки Node.js и MongoDB.

## Вариант Kubernetes

Подготовьте локальный кластер с StorageClass по умолчанию и загрузите туда образ `sklad-potok:local`. Например, для уже созданного кластера kind с именем `sklad`:

```powershell
docker build -t sklad-potok:local .
kind load docker-image sklad-potok:local --name sklad
kubectl --context kind-sklad apply -f deploy/kubernetes.json
kubectl --context kind-sklad -n sklad-potok rollout status deployment/gateway --timeout=120s
kubectl --context kind-sklad -n sklad-potok port-forward service/gateway 8081:3000
```

После перенаправления откройте [локальный шлюз Kubernetes](http://127.0.0.1:8081). В Kubernetes каждый прикладной компонент работает в Deployment, базы — в двух StatefulSet с отдельными PVC. Для Compose и Kubernetes используются независимые хранилища.

Для автономной проверки структуры 11 ресурсов по схемам Kubernetes 1.32 выполните:

```powershell
docker run --rm --mount "type=bind,source=$($PWD.Path)/deploy,target=/manifests,readonly" `
  ghcr.io/yannh/kubeconform:v0.7.0 -strict -summary -kubernetes-version 1.32.0 /manifests/kubernetes.json
```
