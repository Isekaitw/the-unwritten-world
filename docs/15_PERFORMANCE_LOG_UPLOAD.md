# 效能紀錄上傳設定

本功能只在遊戲網址包含 `?perf=1` 時顯示。它使用 GitHub App 的 OAuth Authorization Code + PKCE，不使用 Personal Access Token，也不需要把 App secret 放進網頁。

## 一次性 GitHub App 設定

1. 在 GitHub 建立一個新的 GitHub App（Settings → Developer settings → GitHub Apps → New GitHub App）。
2. Homepage URL 與 Callback URL 都填入：
   `https://isekaitw.github.io/the-unwritten-world/`
3. 在 Repository permissions 設定 **Contents: Read and write**；其他權限維持 No access。
4. 建立後，將 App 安裝到帳號，Repository access 選 **Only select repositories**，只勾選 `the-unwritten-world`。
5. 從 App 設定頁複製 **Client ID**（不是 App ID，也不是 Client Secret）。Client Secret 不需要提供給遊戲或任何人。
6. 回到遊戲 `?perf=1` 浮層，貼上 Client ID，按「連結 GitHub」，並在 GitHub 授權畫面確認。

GitHub 官方文件：
- 建立 GitHub App：https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app
- GitHub App 使用者授權與 PKCE：https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app

## 上傳與讀取

1. 開啟遊戲網址並加上 `?perf=1`。
2. 開始遊戲並移動角色，讓效能記錄累積。
3. 按「上傳 JSON 至 GitHub」。每次上傳會在 `performance-logs/` 新增一份時間戳 JSON，不會覆蓋舊檔。
4. 上傳成功後，浮層會顯示該檔案的 GitHub 連結。之後可直接請 ChatGPT 讀取 `performance-logs/` 的最新紀錄。

## 權限與隱私

- GitHub App 只要求此 repository 的 Contents 讀寫權限；安裝時只選這個 repository。
- Client ID 會保存在此瀏覽器；OAuth access／refresh token 也只保存在此瀏覽器的 localStorage，不會寫入遊戲檔案或 JSON。
- access token 約 8 小時到期；遊戲會使用 refresh token 自動更新。長期未使用導致 refresh token 過期時，需要重新授權。
- 「解除」只清除此瀏覽器保存的 token；若要撤銷 App 的 repository 存取權，還要到 GitHub 設定移除授權或解除安裝。
- Repository 是公開的，因此上傳的效能 JSON 也公開可讀。紀錄包含瀏覽器資訊、視窗尺寸、遊戲內角色座標、輸入事件與函式耗時；不要把私人資料放進效能紀錄。
- 原本「匯出最近 120 秒 JSON」下載功能仍保留，供 GitHub 授權失敗時備用。
