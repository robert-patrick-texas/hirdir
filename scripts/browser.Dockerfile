# Where scripts/browser.sh runs the browser scenarios: Playwright's own image, with its
# browsers and Node, and the few tools that script asks for which the image has not got.
# It is built with nothing of the tree, which is mounted when it runs.
ARG PLAYWRIGHT
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT}
RUN apt-get update \
    && apt-get install --yes --no-install-recommends iproute2 python3
