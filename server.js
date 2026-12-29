import http from 'node:http';

http
  .createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('The test example works.\n');
  })
  .listen(Number(process.env.PORT) || 3000, '0.0.0.0');
