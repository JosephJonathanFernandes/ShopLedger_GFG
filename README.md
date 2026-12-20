# ShopLedger_GFG

ShopLedger is a Node.js and Express point-of-sale application for inventory, GST invoicing and Khata credit ledgers.

Install dependencies with `npm install` and start locally with `npm start`.
Run the regression suite with `node --test`.

The application expects a local `data/db.json`, which is excluded from version control because it contains customer records. Supply a local database before starting the app.
Set `SHOPLEDGER_ADMIN_KEY` in the environment to enable admin export.
