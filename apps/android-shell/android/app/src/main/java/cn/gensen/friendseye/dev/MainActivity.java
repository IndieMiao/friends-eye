package cn.gensen.friendseye.dev;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

/**
 * 页面从安装包里读，网址用测试服的域名（capacitor.config.ts 的 server.hostname）；
 * 同域名下 /api/ 开头的请求不让 Capacitor 截走，交给 WebView 正常发到测试服，
 * 这样接口、照片和登录 Cookie 都和浏览器里一样是同源的。
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        bridge.setWebViewClient(new ApiPassThroughClient(bridge));
    }

    @Override
    public void onPause() {
        super.onPause();
        // 登录 Cookie 及时写盘，切到后台被系统杀掉后再打开仍是登录状态。
        CookieManager.getInstance().flush();
    }

    static final class ApiPassThroughClient extends BridgeWebViewClient {

        private final String host;

        ApiPassThroughClient(Bridge bridge) {
            super(bridge);
            this.host = bridge.getHost();
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            String path = url.getPath();
            if (host != null && host.equalsIgnoreCase(url.getHost()) && path != null && path.startsWith("/api/")) {
                return null;
            }
            return super.shouldInterceptRequest(view, request);
        }
    }
}
