import express from 'express';

const app = express();
app.disable('x-powered-by');
app.get('/', (req, res) => res.send('The Express example works.\n'));

app.listen(Number(process.env.PORT) || 3000, '0.0.0.0');
