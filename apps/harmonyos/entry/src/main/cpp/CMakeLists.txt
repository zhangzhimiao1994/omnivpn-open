cmake_minimum_required(VERSION 3.10)
project(omnivpn_core)

set(NATIVERENDER_ROOT_PATH ${CMAKE_CURRENT_SOURCE_DIR})
add_library(omnivpn_core SHARED omnivpn_napi.cpp)
target_link_libraries(omnivpn_core PUBLIC libace_napi.z.so libhilog_ndk.z.so)
