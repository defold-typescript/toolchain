#include <assert.h>
#include <dmsdk/sdk.h>
#include <dmsdk/dlib/hash.h>
#include <dmsdk/dlib/buffer.h>
#include <dmsdk/dlib/message.h>
#include <dmsdk/dlib/vmath.h>
#include <dmsdk/gameobject/script.h>
#include <gamesys/gamesys_ddf.h>
#include "onion_ddf.h"
#include <onion/onion.h>
#include "res_onion_model.h"
#include "comp_onion_model.h"

// Not in dmSDK yet
namespace dmScript
{
	bool GetURL(lua_State* L, dmMessage::URL* out_url);
}

namespace Onion
{
	using namespace dmVMath;

	static const char*    UNKNOWN_FILENAME     = "unknown_filename";
	static const char*    ONION_MODEL_EXT      = "onionmodelc";
	static const dmhash_t ONION_MODEL_EXT_HASH = dmHashString64(ONION_MODEL_EXT);

	OnionEventCallback g_OnionEventHandlers[ONION_EVENT_COUNT];

	static int EventDebugDrawListner(lua_State* L)
	{
		OnionEventCallback* event_debug_draw = &g_OnionEventHandlers[ONION_EVENT_DEBUG_DRAW];

		if (event_debug_draw->m_Callback != LUA_NOREF)
		{
			dmLogError("Callback event_debug_draw_listner already registered.");
			return 0;
		}

		event_debug_draw->m_L = dmScript::GetMainThread(L);
		luaL_checktype(L, 1, LUA_TFUNCTION);
		lua_pushvalue(L, 1);
		event_debug_draw->m_Callback = dmScript::Ref(L, LUA_REGISTRYINDEX);
		dmScript::GetInstance(L);
		event_debug_draw->m_Self = dmScript::Ref(L, LUA_REGISTRYINDEX);

		return 0;
	}

	static int LoadSymbolGroup(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		dmBuffer::HBuffer buffer = dmScript::CheckBufferUnpack(L, 1);

		uint8_t* data = 0x0;
		uint32_t size = 0;

		dmBuffer::Result res = dmBuffer::GetBytes(buffer, (void**) &data, &size);

		if (res == dmBuffer::RESULT_OK)
			Onion::LoadSymbolGroupResource(UNKNOWN_FILENAME, data, size);

		return 0;
	}

	static int ReleaseStorage(lua_State* L)
	{
		Onion::ReleaseStorage();
		return 0;
	}

	static int LoadAnim(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		dmBuffer::HBuffer buffer = dmScript::CheckBufferUnpack(L, 1);

		uint8_t* data = 0x0;
		uint32_t size = 0;

		dmBuffer::Result res = dmBuffer::GetBytes(buffer, (void**) &data, &size);

		if (res == dmBuffer::RESULT_OK)
			Onion::LoadAnimResource(UNKNOWN_FILENAME, data, size);

		return 0;
	}

	static int BindAtlas(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		dmhash_t hash_atlas_name = dmScript::CheckHashOrString(L, 1);
		Onion::BindAtlasResource(hash_atlas_name);

		return 0;
	}

	static int SetEntity(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmMessage::URL receiver;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, &receiver);
		dmhash_t hashed_entity_name = dmScript::CheckHashOrString(L, 2);

		if (!Onion::ComponentSetEntity(component, hashed_entity_name))
		{
			char str[512];
			return DM_LUA_ERROR("Failed to set 'Onion' entity '%s' in component %s", dmHashReverseSafe64(hashed_entity_name), dmScript::UrlToString(&receiver, str, sizeof(str)));
		}

		return 0;
	}

	static int SetSymbolGroup(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmMessage::URL receiver;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, &receiver);

		dmhash_t hash_symbol_group_name = dmScript::CheckHashOrString(L, 2);

		if (!Onion::ComponentSetSymbolGroup(component, hash_symbol_group_name))
		{
			char str[512];
			return DM_LUA_ERROR("Failed to set 'Onion' symbol group '%s' in component %s", dmHashReverseSafe64(hash_symbol_group_name), dmScript::UrlToString(&receiver, str, sizeof(str)));
		}

		return 0;
	}

	static int GetSymbolGroupsInfo(lua_State* L)
	{
		int top = lua_gettop(L);

		lua_newtable(L);

		Onion::Script_FillSymbolGroupsInfo(L);

		assert(top + 1 == lua_gettop(L));
		return 1;
	}

	static int GetEntitiesInfo(lua_State* L)
	{
		int top = lua_gettop(L);

		lua_newtable(L);

		Onion::Script_FillEntitiesInfo(L);

		assert(top + 1 == lua_gettop(L));
		return 1;
	}

	static int GetAnimationsInfo(lua_State* L)
	{
		int top = lua_gettop(L);

		dmhash_t hash_entity_name = dmScript::CheckHashOrString(L, 1);

		lua_newtable(L);

		Onion::Script_FillAnimationsFromEntityInfo(L, hash_entity_name);

		assert(top + 1 == lua_gettop(L));
		return 1;
	}

	static int GetStatistics(lua_State* L)
	{
		int top = lua_gettop(L);

		dmhash_t hash_entity_name    = dmScript::CheckHashOrString(L, 1);
		dmhash_t hash_animation_name = dmScript::CheckHashOrString(L, 2);

		uint32_t frame = 0;

		if (lua_isnumber(L, 3))
			frame = (uint32_t) lua_tonumber(L, 3);

		lua_newtable(L);

		Onion::Script_FillStatistics(L, hash_entity_name, hash_animation_name, frame);

		assert(top + 1 == lua_gettop(L));
		return 1;
	}

	static int GetNumberFrames(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 1);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		uint32_t result = Onion::ComponentGetNumberFrames(component);

		lua_pushinteger(L, result);
		return 1;
	}

	static int GetCurrentFrameId(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 1);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		uint32_t result = Onion::ComponentGetCurrentFrameId(component);

		lua_pushinteger(L, result);
		return 1;
	}

	static int SetFrameForce(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		int32_t frame = -1;

		if (lua_isnumber(L, 2))
			frame = (int32_t) lua_tonumber(L, 2);

		Onion::ComponentSetFrameForce(component, frame);

		return 0;
	}

	static int Pause(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		Onion::ComponentPause(component);

		return 0;
	}

	static int Resume(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		Onion::ComponentResume(component);

		return 0;
	}

	static int SetFirstFrameForceAll(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);
		Onion::SetFirstFrameForceAllComponents();
		return 0;
	}

	static int UnsetFirstFrameForceAll(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);
		Onion::UnsetFirstFrameForceAllComponents();
		return 0;
	}

	static int PlayAnimation(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);
		int top = lua_gettop(L);

		dmMessage::URL sender;
		dmMessage::URL receiver;

		OnionModelComponent*       component     = 0x0;
		dmScript::LuaCallbackInfo* callback_info = 0x0;
		lua_Number offset = 0.0;

		dmScript::GetURL(L, &sender);
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, &receiver);

		dmhash_t hashed_animation_name  = dmScript::CheckHashOrString(L, 2);
		dmGameObject::Playback playback = (dmGameObject::Playback) luaL_checkinteger(L, 3);

		if (top > 3)
		{
			if (!lua_isnil(L, 4))
			{
				luaL_checktype(L, 4, LUA_TTABLE);
				lua_pushvalue(L, 4);

				lua_getfield(L, -1, "offset");
				offset = lua_isnil(L, -1) ? 0.0 : luaL_checknumber(L, -1);
				lua_pop(L, 1);

				lua_pop(L, 1);
			}
		}

		if (top > 4)
		{
			if (lua_isfunction(L, 5))
				callback_info = dmScript::CreateCallback(L, 5);
		}

		if (!Onion::ComponentPlayAnimation(component, hashed_animation_name, playback, (float) offset, callback_info, &sender, &receiver))
		{
			if (callback_info)
				dmScript::DestroyCallback(callback_info);
		}

		return 0;
	}

	static int HideLayer(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		dmhash_t hashed_layer_name = dmScript::CheckHashOrString(L, 2);

		Onion::ComponentHideLayer(component, hashed_layer_name);

		return 0;
	}

	static int ShowLayer(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		dmhash_t hashed_layer_name = dmScript::CheckHashOrString(L, 2);

		Onion::ComponentShowLayer(component, hashed_layer_name);

		return 0;
	}

	static int ShowAllLayers(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		Onion::ComponentShowAllLayers(component);

		return 0;
	}

	static int HideSymbol(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		dmhash_t hashed_name = dmScript::CheckHashOrString(L, 2);

		Onion::ComponentHideSymbol(component, hashed_name);

		return 0;
	}
	
	static int ShowSymbol(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		dmhash_t hashed_name = dmScript::CheckHashOrString(L, 2);

		Onion::ComponentShowSymbol(component, hashed_name);

		return 0;
	}

	static int ShowAllSymbols(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		Onion::ComponentShowAllSymbols(component);

		return 0;
	}

	static int OverrideSymbol(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		dmhash_t hashed_from_name = dmScript::CheckHashOrString(L, 2);
		dmhash_t hashed_to_name = dmScript::CheckHashOrString(L, 3);
		dmhash_t hashed_symbol_group_name = dmScript::CheckHashOrString(L, 4);

		Onion::ComponentOverrideSymbol(component, hashed_from_name, hashed_to_name, hashed_symbol_group_name);

		return 0;
	}

	static int ClearOverrideSymbol(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		dmhash_t hashed_symbol_name = dmScript::CheckHashOrString(L, 2);

		Onion::ComponentClearOverrideSymbol(component, hashed_symbol_name);

		return 0;
	}

	static int ClearAllOverrideSymbols(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		Onion::ComponentClearAllOverrideSymbols(component);

		return 0;
	}

	static int AddOverrideSymbolGroup(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		dmhash_t hashed_symbol_group_name = dmScript::CheckHashOrString(L, 2);

		Onion::ComponentAddOverrideSymbolGroup(component, hashed_symbol_group_name);

		return 0;
	}

	static int ClearOverrideSymbolGroup(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		dmhash_t hashed_symbol_group_name = dmScript::CheckHashOrString(L, 2);

		Onion::ComponentClearOverrideSymbolGroup(component, hashed_symbol_group_name);

		return 0;
	}

	static int ClearAllOverrideSymbolGroups(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);
		Onion::ComponentClearAllOverrideSymbolGroups(component);

		return 0;
	}

	static int SetHFlip(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);
		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		bool flip = false;
		if (lua_isboolean(L, 2))
			flip = (bool) lua_toboolean(L, 2);

		Onion::ComponentSetHFlip(component, flip);

		return 0;
	}

	static int SetVFlip(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		bool flip = false;
		if (lua_isboolean(L, 2))
			flip = (bool) lua_toboolean(L, 2);

		Onion::ComponentSetVFlip(component, flip);

		return 0;
	}

	static int GetBlendMode(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 1);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		lua_pushnumber(L, (lua_Number) component->m_BlendMode);

		return 1;
	}

	static int SetBlendMode(lua_State* L)
	{
		DM_LUA_STACK_CHECK(L, 0);

		OnionModelComponent* component = 0x0;
		dmScript::GetComponentFromLua(L, 1, ONION_MODEL_EXT, 0, (void**) &component, 0);

		uint16_t blend_mode = (uint16_t) luaL_checknumber(L, 2);

		Onion::ComponentSetBlendMode(component, blend_mode);

		return 0;
	}

	static const luaL_reg ONION_FUNCTIONS[] =
	{
		{"set_entity",                       SetEntity},
		{"set_symbol_group",                 SetSymbolGroup},
		{"get_symbol_groups_info",           GetSymbolGroupsInfo},
		{"get_entities_info",                GetEntitiesInfo},
		{"get_animations_info",              GetAnimationsInfo},
		{"get_current_frame_id",             GetCurrentFrameId},
		{"get_number_frames",                GetNumberFrames},
		{"pause",                            Pause},
		{"resume",                           Resume},
		{"play_animation",                   PlayAnimation},
		{"hide_layer",                       HideLayer},
		{"show_layer",                       ShowLayer},
		{"show_all_layers",                  ShowAllLayers},
		{"hide_symbol",                      HideSymbol},
		{"show_symbol",                      ShowSymbol},
		{"show_all_symbols",                 ShowAllSymbols},
		{"override_symbol",                  OverrideSymbol},
		{"clear_override_symbol",            ClearOverrideSymbol},
		{"clear_all_override_symbols",       ClearAllOverrideSymbols},
		{"add_override_symbol_group",        AddOverrideSymbolGroup},
		{"clear_override_symbol_group",      ClearOverrideSymbolGroup},
		{"clear_all_override_symbol_groups", ClearAllOverrideSymbolGroups},
		{"set_hflip",                        SetHFlip},
		{"set_vflip",                        SetVFlip},
		{"get_blend_mode",                   GetBlendMode},
		{"set_blend_mode",                   SetBlendMode},
		{0, 0}
	};

	static const luaL_reg ONION_SERVICE_FUNCTIONS[] =
	{
		{"event_debug_draw_listner",    EventDebugDrawListner},
		{"release_storage",             ReleaseStorage},
		{"load_symbol_group",           LoadSymbolGroup},
		{"load_anim",                   LoadAnim},
		{"bind_atlas",                  BindAtlas},
		{"set_frame_force",             SetFrameForce},
		{"set_first_frame_force_all",   SetFirstFrameForceAll},
		{"unset_first_frame_force_all", UnsetFirstFrameForceAll},
		{"get_statistics",              GetStatistics},
		{0, 0}
	};

	void ScriptOnionGoRegister(lua_State* L)
	{
		int top = lua_gettop(L);

		luaL_register(L, "onion", ONION_FUNCTIONS);

		lua_pushnumber(L, 0);
		lua_setfield(L, -2, "BLEND_ALPHA");
		lua_pushnumber(L, 1);
		lua_setfield(L, -2, "BLEND_ADD");
		lua_pushnumber(L, 2);
		lua_setfield(L, -2, "BLEND_MULTIPLY");
		lua_pushnumber(L, 3);
		lua_setfield(L, -2, "BLEND_SCREEN");

		lua_newtable(L);
    	luaL_register(L, 0, ONION_SERVICE_FUNCTIONS);
	    lua_setfield(L, -2, "service");

		lua_pop(L, 1);

		assert(lua_gettop(L) == top);
	}

	void ScriptOnionGoUnregister(lua_State* L)
	{
		ReleaseBoundAtlasResources();
	}
} // namespace Onion
