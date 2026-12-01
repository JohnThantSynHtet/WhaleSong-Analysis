package com.whalesong.app.share;

import jakarta.servlet.*;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;

public class ShareFilter implements Filter {
    private final ShareRepository shareRepository;

    public ShareFilter(ShareRepository shareRepository) {
        this.shareRepository = shareRepository;
    }

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest request = (HttpServletRequest) req;
        String path = URLDecoder.decode(request.getRequestURI(), StandardCharsets.UTF_8);
        String me = request.getRemoteUser();
        if (path.equals("/api/songs/all")) {
            request.getRequestDispatcher("/api/share/all").forward(req, res);
            return;
        }
        boolean allowed = true;
        if (path.startsWith("/api/songs/")) {
            allowed = false;
        } else {
            if (path.contains("-song/")) {
                allowed = false;
            }
        }
        if (path.equals("/api/songs/upload")) {
            allowed = true;
        }
        for (Share share : shareRepository.findByUsername(me)) {
            String id = "/" + share.getSongId();
            if (path.equals("/api/songs/file" + id) || path.equals("/api/songs/clean" + id)
                    || path.equals("/api/songs/analyze" + id)) {
                allowed = true;
            }
            if (path.equals("/api/songs" + id + "/annotations")
                    || path.startsWith("/api/songs" + id + "/annotations/")) {

                if ("GET".equalsIgnoreCase(request.getMethod())
                        || "HEAD".equalsIgnoreCase(request.getMethod())) {
                    allowed = true;
                } else if (share.getOwner().equals(me)) {
                    allowed = true;
                }
            }
            if (share.getOwner().equals(me)) {
                if (path.equals("/api/songs" + id)
                        || path.equals("/api/songs" + id + "/rename")
                        || path.equals("/api/songs" + id + "/move")
                        || path.endsWith("-song" + id)) {

                    allowed = true;
                }
            }
        }
        if (allowed) {
            chain.doFilter(req, res);
        } else {
            ((HttpServletResponse) res).sendError(HttpServletResponse.SC_FORBIDDEN);
        }
    }
}
