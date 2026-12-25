#include "napi/native_api.h"
#include <atomic>
#include <csignal>
#include <cstring>
#include <string>
#include <sys/wait.h>
#include <unistd.h>

/**
 * HarmonyOS NEXT 原生 NAPI 核心桥接模块 (libomnivpn_core.so)
 * 负责拉起随 HAP 打包的 libsingbox.so 子进程并管理 TUN fd 生命周期与运行状态
 */
namespace {
std::atomic<pid_t> g_corePid{-1};
std::atomic<int> g_tunFd{-1};
std::atomic<bool> g_running{false};
}

static napi_value StartCore(napi_env env, napi_callback_info info) {
    size_t argc = 3;
    napi_value args[3] = {nullptr};
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

    char binPath[512] = {0};
    char configPath[512] = {0};
    size_t binLen = 0, cfgLen = 0;
    int32_t tunFd = -1;

    if (argc >= 3) {
        napi_get_value_string_utf8(env, args[0], binPath, sizeof(binPath) - 1, &binLen);
        napi_get_value_string_utf8(env, args[1], configPath, sizeof(configPath) - 1, &cfgLen);
        napi_get_value_int32(env, args[2], &tunFd);
    }

    if (g_corePid.load() > 0) {
        kill(g_corePid.load(), SIGTERM);
        waitpid(g_corePid.load(), nullptr, WNOHANG);
        g_corePid.store(-1);
    }

    g_tunFd.store(tunFd);
    bool ok = false;
    if (binLen > 0 && cfgLen > 0 && access(binPath, X_OK) == 0) {
        pid_t pid = fork();
        if (pid == 0) {
            execl(binPath, "libsingbox.so", "run", "-c", configPath, nullptr);
            _exit(127);
        } else if (pid > 0) {
            g_corePid.store(pid);
            g_running.store(true);
            ok = true;
        }
    }

    napi_value result;
    napi_get_boolean(env, ok, &result);
    return result;
}

static napi_value StopCore(napi_env env, napi_callback_info) {
    pid_t pid = g_corePid.exchange(-1);
    if (pid > 0) {
        kill(pid, SIGTERM);
        waitpid(pid, nullptr, WNOHANG);
    }
    g_tunFd.store(-1);
    g_running.store(false);
    napi_value result;
    napi_get_boolean(env, true, &result);
    return result;
}

static napi_value IsRunning(napi_env env, napi_callback_info) {
    napi_value result;
    napi_get_boolean(env, g_running.load(), &result);
    return result;
}

EXTERN_C_START
static napi_value Init(napi_env env, napi_value exports) {
    napi_property_descriptor desc[] = {
        {"startCore", nullptr, StartCore, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"stopCore", nullptr, StopCore, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"isRunning", nullptr, IsRunning, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    napi_define_properties(env, exports, sizeof(desc) / sizeof(desc[0]), desc);
    return exports;
}
EXTERN_C_END

static napi_module omnivpnModule = {
    .nm_version = 1,
    .nm_flags = 0,
    .nm_filename = nullptr,
    .nm_register_func = Init,
    .nm_modname = "omnivpn_core",
    .nm_priv = nullptr,
    .reserved = {0},
};

extern "C" __attribute__((constructor)) void RegisterOmniVpnModule(void) {
    napi_module_register(&omnivpnModule);
}
