package com.whalesong.app.share;

import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class ShareConfig {
    @Bean
    public FilterRegistrationBean<ShareFilter> shareFilter(ShareRepository shareRepository) {
        FilterRegistrationBean<ShareFilter> bean = new FilterRegistrationBean<>();
        bean.setFilter(new ShareFilter(shareRepository));
        bean.addUrlPatterns("/api/songs/*", "/api/library/*", "/api/libraries/*");
        return bean;
    }
}
