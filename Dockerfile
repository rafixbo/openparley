FROM node:22-alpine
WORKDIR /app
COPY package.json README.md LICENSE ./
COPY src ./src
COPY public ./public
COPY examples ./examples
ENV OPENPARLEY_DATA=/data/data.json PORT=4317
VOLUME ["/data"]
EXPOSE 4317
CMD ["node", "src/cli.js", "serve", "--host", "0.0.0.0"]
